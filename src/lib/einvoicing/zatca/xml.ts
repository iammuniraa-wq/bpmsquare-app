import { ZATCA_RULES, type EinvoiceBuyer, type EinvoiceDocType, type EinvoiceLineInput, type EinvoiceSeller, type StructuredAddress, type VatCategory } from "../rules";
import { computeVatTotals, toHalalas, type VatTotals } from "../totals";
import { escapeAttr, escapeText } from "./c14n";
import { NS } from "./hash";
import { ZATCA_UNVERIFIED } from "./unverified";

// snapshot -> UBL 2.1 invoice in ZATCA's profile (design section 5). Pure: the same snapshot always gives the same bytes.
// The body is written with no insignificant whitespace and already in Canonical XML 1.1 form (attributes sorted, end tags
// explicit, C14N escaping), so the hashed part is exactly these bytes minus the three excluded elements -- removing them
// leaves no whitespace behind. Element order follows the UBL 2.1 schema sequences.

export const BUILDER_VERSION = 1;

export type ZatcaPath = "standard" | "simplified";

export type ZatcaLineInput = EinvoiceLineInput & {
  /** VATEX-SA-... code; required on a Z, E or O line (BR-KSA-69). */
  vat_exemption_code?: string | null;
};

export type ZatcaSnapshot = {
  builderVersion: number;
  /** Invoice number (`invoices.ref`). */
  ref: string;
  /** UUID of this document. */
  uuid: string;
  /** Issue instant, ISO 8601 with zone. */
  issuedAt: string;
  docType: EinvoiceDocType;
  /** Clearance (standard, B2B) or reporting (simplified, B2C). A note follows the path of the invoice it corrects. */
  path: ZatcaPath;
  /** Invoice counter value (ICV). */
  icv: number;
  /** Previous invoice hash (PIH): FIRST_PREVIOUS_HASH for the first document of a chain. */
  previousHash: string;
  /** Supply (delivery) date YYYY-MM-DD; mandatory on a standard tax invoice (BR-KSA-15). */
  supplyDate?: string | null;
  /** Number of the invoice a credit or debit note corrects (BR-KSA-56). */
  originalRef?: string | null;
  /** Reason of a credit or debit note (BR-KSA-17). */
  reason?: string | null;
  seller: EinvoiceSeller;
  buyer: EinvoiceBuyer | null;
  discount: { discount_type?: string | null; discount_pct?: number | null; discount_fixed?: number | null };
  lines: ZatcaLineInput[];
  /** UNTDID 4461 code; paymentMeansCode() picks the default when absent. */
  paymentMeansCode?: string | null;
};

export class ZatcaBuildError extends Error {}

/** The exemption codes of [XML 11.2.4] with their English reason text (used when a line gives no reason of its own). */
export const VATEX_CODES: Record<string, { category: VatCategory; reason: string }> = {
  "VATEX-SA-29": { category: "E", reason: "Financial services mentioned in Article 29 of the VAT Regulations" },
  "VATEX-SA-29-7": { category: "E", reason: "Life insurance services mentioned in Article 29 of the VAT Regulations" },
  "VATEX-SA-30": { category: "E", reason: "Real estate transactions mentioned in Article 30 of the VAT Regulations" },
  "VATEX-SA-32": { category: "Z", reason: "Export of goods" },
  "VATEX-SA-33": { category: "Z", reason: "Export of services" },
  "VATEX-SA-34-1": { category: "Z", reason: "The international transport of Goods" },
  "VATEX-SA-34-2": { category: "Z", reason: "International transport of passengers" },
  "VATEX-SA-34-3": { category: "Z", reason: "Services directly connected and incidental to a Supply of international passenger transport" },
  "VATEX-SA-34-4": { category: "Z", reason: "Supply of a qualifying means of transport" },
  "VATEX-SA-34-5": { category: "Z", reason: "Any services relating to Goods or passenger transportation, as defined in article twenty five of these Regulations" },
  "VATEX-SA-35": { category: "Z", reason: "Medicines and medical equipment" },
  "VATEX-SA-36": { category: "Z", reason: "Qualifying metals" },
  "VATEX-SA-EDU": { category: "Z", reason: "Private education to citizen" },
  "VATEX-SA-HEA": { category: "Z", reason: "Private healthcare to citizen" },
  "VATEX-SA-MLTRY": { category: "Z", reason: "Supply of qualified military goods" },
  "VATEX-SA-OOS": { category: "O", reason: "Not subject to VAT" },
};

// ---- text and number helpers ----

/** XML 1.0 forbids most C0 controls and lone surrogates; line breaks are normalised to LF as a parser would. */
export function cleanText(v: unknown): string {
  if (v == null) return "";
  return String(v)
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "")
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "$1")
    .trim();
}

/** Whole halalas -> "123.45" (two decimals, BR-KSA-DEC rules). */
export function money(halalas: number): string {
  if (!Number.isInteger(halalas)) throw new ZatcaBuildError("Money must be whole halalas");
  const neg = halalas < 0;
  const a = Math.abs(halalas);
  return `${neg ? "-" : ""}${Math.floor(a / 100)}.${String(a % 100).padStart(2, "0")}`;
}

/** A quantity or unit price as a plain decimal (no exponent), up to 6 decimals. */
export function decimal(n: number): string {
  if (!Number.isFinite(n)) throw new ZatcaBuildError("Not a finite number");
  const fixed = Math.abs(n).toFixed(6).replace(/\.?0+$/, "");
  return `${n < 0 && fixed !== "0" ? "-" : ""}${fixed}`;
}

const percent = (rate: number) => rate.toFixed(2);

const UNIT_CODES: Record<string, string> = {
  pce: "PCE", pc: "PCE", pcs: "PCE", piece: "PCE", pieces: "PCE", no: "PCE", nos: "PCE", each: "PCE", ea: "PCE", unit: "PCE", units: "PCE",
  kg: "KGM", kgs: "KGM", g: "GRM", gm: "GRM", ton: "TNE", tons: "TNE", tonne: "TNE", mt: "TNE",
  m: "MTR", mtr: "MTR", km: "KMT", m2: "MTK", sqm: "MTK", m3: "MTQ", cbm: "MTQ",
  l: "LTR", ltr: "LTR", litre: "LTR", liter: "LTR",
  hr: "HUR", hrs: "HUR", hour: "HUR", hours: "HUR", day: "DAY", days: "DAY", month: "MON", months: "MON",
  set: "SET", sets: "SET", box: "BX", lot: "LO", ls: "LS", lumpsum: "LS",
};

const KNOWN_UNIT_CODES = new Set(Object.values(UNIT_CODES));

/** The free-text unit of a line -> a UN/ECE Rec 20 code; anything unknown is a piece. */
export function unitCode(uom: string | null | undefined): string {
  const raw = (uom ?? "").trim();
  if (KNOWN_UNIT_CODES.has(raw)) return raw;
  return UNIT_CODES[raw.toLowerCase().replace(/[\s.]/g, "")] ?? "PCE";
}

// ---- decisions isolated for S0 ----

const pad2 = (n: number) => String(n).padStart(2, "0");

/** UNVERIFIED until S0 (ZATCA_UNVERIFIED.issueTimeZone): IssueDate and IssueTime of the document. */
export function issueDateTime(iso: string): { date: string; time: string } {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) throw new ZatcaBuildError("Bad issue time");
  if (ZATCA_UNVERIFIED.issueTimeZone === "utc-z") {
    return { date: d.toISOString().slice(0, 10), time: `${d.toISOString().slice(11, 19)}Z` };
  }
  // The Kingdom is UTC+3 all year (no daylight saving).
  const r = new Date(d.getTime() + 3 * 3600_000);
  return { date: r.toISOString().slice(0, 10), time: `${pad2(r.getUTCHours())}:${pad2(r.getUTCMinutes())}:${pad2(r.getUTCSeconds())}` };
}

/** UNVERIFIED until S0 (ZATCA_UNVERIFIED.paymentMeansDefault). */
export function paymentMeansCode(path: ZatcaPath, explicitCode?: string | null): string {
  const c = cleanText(explicitCode);
  if (c) return c;
  return ZATCA_UNVERIFIED.paymentMeansDefault[path];
}

/** UNVERIFIED until S0 (ZATCA_UNVERIFIED.lineVatBasis): line TaxAmount and RoundingAmount in halalas. */
export function lineTaxTotal(netHalalas: number, indicativeVat: number): { tax: number; rounding: number } {
  return { tax: indicativeVat, rounding: netHalalas + indicativeVat };
}

// ---- writer ----

type Attrs = Record<string, string | null | undefined>;

/** One element in canonical form: attributes sorted (all ours are unqualified), always an explicit end tag. */
function el(name: string, attrs: Attrs | null, ...content: (string | null | undefined | false)[]): string {
  const a = Object.entries(attrs ?? {})
    .filter((e): e is [string, string] => e[1] != null)
    .sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0))
    .map(([k, v]) => ` ${k}="${escapeAttr(v)}"`)
    .join("");
  return `<${name}${a}>${content.filter((c): c is string => typeof c === "string").join("")}</${name}>`;
}

const txt = (name: string, value: string, attrs: Attrs | null = null) => el(name, attrs, escapeText(value));
const opt = (name: string, value: string | null | undefined) => {
  const v = cleanText(value);
  return v ? txt(name, v) : null;
};
const amount = (name: string, halalas: number) => txt(name, money(halalas), { currencyID: ZATCA_RULES.currency });

const SCHEMED_CATEGORY = { schemeAgencyID: "6", schemeID: "UN/ECE 5305" };
const SCHEMED_VAT = { schemeAgencyID: "6", schemeID: "UN/ECE 5153" };

const TYPE_CODE: Record<EinvoiceDocType, string> = { standard: "388", simplified: "388", credit_note: "381", debit_note: "383" };

/** Seven flags: invoice subtype (01 standard, 02 simplified), then third party, nominal, export, summary, self-billed. */
export function invoiceTypeName(path: ZatcaPath): string {
  return path === "standard" ? "0100000" : "0200000";
}

function postalAddress(a: StructuredAddress): string | null {
  const parts = [
    opt("cbc:StreetName", a.street),
    opt("cbc:BuildingNumber", a.building_number),
    opt("cbc:CitySubdivisionName", a.district),
    opt("cbc:CityName", a.city),
    opt("cbc:PostalZone", a.postal_code),
    cleanText(a.country) ? el("cac:Country", null, txt("cbc:IdentificationCode", cleanText(a.country))) : null,
  ];
  return parts.some(Boolean) ? el("cac:PostalAddress", null, ...parts) : null;
}

const taxScheme = (companyId: string | null) =>
  el("cac:PartyTaxScheme", null, companyId ? txt("cbc:CompanyID", companyId) : null, el("cac:TaxScheme", null, txt("cbc:ID", "VAT")));

function sellerParty(s: EinvoiceSeller): string {
  const name = cleanText(s.name_ar) || cleanText(s.name);
  const crn = cleanText(s.crn);
  return el(
    "cac:AccountingSupplierParty",
    null,
    el(
      "cac:Party",
      null,
      crn ? el("cac:PartyIdentification", null, txt("cbc:ID", crn, { schemeID: "CRN" })) : null,
      postalAddress(s.address),
      taxScheme(cleanText(s.vat_number) || null),
      el("cac:PartyLegalEntity", null, txt("cbc:RegistrationName", name)),
    ),
  );
}

const BUYER_SCHEMES = ["TIN", "CRN", "MOM", "MLS", "700", "SAG", "NAT", "GCC", "IQA", "PAS", "OTH"];

function buyerIdentification(b: EinvoiceBuyer): string | null {
  const crn = cleanText(b.crn);
  if (crn) return el("cac:PartyIdentification", null, txt("cbc:ID", crn, { schemeID: "CRN" }));
  const id = cleanText(b.id_number);
  const scheme = cleanText(b.id_scheme).toUpperCase();
  if (id && BUYER_SCHEMES.includes(scheme)) return el("cac:PartyIdentification", null, txt("cbc:ID", id, { schemeID: scheme }));
  return null;
}

function buyerParty(b: EinvoiceBuyer | null): string {
  if (!b) return el("cac:AccountingCustomerParty", null);
  const name = cleanText(b.name) || cleanText(b.name_ar);
  const vat = cleanText(b.vat_number) || null;
  const parts = [
    buyerIdentification(b),
    postalAddress(b.address),
    vat || name ? taxScheme(vat) : null,
    name ? el("cac:PartyLegalEntity", null, txt("cbc:RegistrationName", name)) : null,
  ];
  if (!parts.some(Boolean)) return el("cac:AccountingCustomerParty", null);
  return el("cac:AccountingCustomerParty", null, el("cac:Party", null, ...parts));
}

function taxCategory(category: VatCategory, rate: number, exemption: { code: string; reason: string } | null): string {
  return el(
    "cac:TaxCategory",
    null,
    txt("cbc:ID", category, SCHEMED_CATEGORY),
    txt("cbc:Percent", percent(rate)),
    exemption ? txt("cbc:TaxExemptionReasonCode", exemption.code) : null,
    exemption ? txt("cbc:TaxExemptionReason", exemption.reason) : null,
    el("cac:TaxScheme", null, txt("cbc:ID", "VAT", SCHEMED_VAT)),
  );
}

const additionalReference = (id: string, attachment: string) =>
  el(
    "cac:AdditionalDocumentReference",
    null,
    txt("cbc:ID", id),
    el("cac:Attachment", null, txt("cbc:EmbeddedDocumentBinaryObject", attachment, { mimeCode: "text/plain" })),
  );

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BASE64_HASH = /^[A-Za-z0-9+/]{43}=$|^[A-Za-z0-9+/]{86}==$/;
const groupKey = (c: VatCategory, r: number) => `${c}@${Math.round(r * 100)}`;

export type InvoiceFacts = {
  totals: VatTotals;
  issueDate: string;
  issueTime: string;
  /** QR tag 1: the seller's RegistrationName. */
  sellerName: string;
  /** QR tag 2. */
  sellerVat: string;
  /** QR tag 4: TaxInclusiveAmount as written. */
  totalWithVat: string;
  /** QR tag 5: the VAT total as written. */
  vatTotal: string;
};

/** Checks the snapshot, computes totals, and returns what the XML and the QR both read. */
export function invoiceFacts(s: ZatcaSnapshot): InvoiceFacts {
  if (s.builderVersion !== BUILDER_VERSION) throw new ZatcaBuildError(`Snapshot was built for builder ${s.builderVersion}, this is ${BUILDER_VERSION}`);
  if (!cleanText(s.ref)) throw new ZatcaBuildError("Invoice number is missing");
  if (!UUID_RE.test(s.uuid)) throw new ZatcaBuildError("Document UUID is not a UUID");
  if (!Number.isInteger(s.icv) || s.icv < 1) throw new ZatcaBuildError("Invoice counter must be a positive whole number");
  if (!BASE64_HASH.test(s.previousHash)) throw new ZatcaBuildError("Previous hash must be a base64 SHA-256");
  if (s.lines.length === 0) throw new ZatcaBuildError("A document needs at least one line");
  const isNote = s.docType === "credit_note" || s.docType === "debit_note";
  if ((s.docType === "standard" && s.path !== "standard") || (s.docType === "simplified" && s.path !== "simplified")) {
    throw new ZatcaBuildError("Document type and path disagree");
  }
  if (isNote && !cleanText(s.originalRef)) throw new ZatcaBuildError("A credit or debit note must name the invoice it corrects");
  if (isNote && !cleanText(s.reason)) throw new ZatcaBuildError("A credit or debit note must give a reason");
  if (s.docType === "standard" && !/^\d{4}-\d{2}-\d{2}$/.test(s.supplyDate ?? "")) throw new ZatcaBuildError("A standard tax invoice needs a supply date");
  if (s.supplyDate && !/^\d{4}-\d{2}-\d{2}$/.test(s.supplyDate)) throw new ZatcaBuildError("Supply date must be YYYY-MM-DD");
  if (s.path === "standard" && !cleanText(s.buyer?.name) && !cleanText(s.buyer?.name_ar)) throw new ZatcaBuildError("A standard document needs the buyer's name");
  const sellerName = cleanText(s.seller.name_ar) || cleanText(s.seller.name);
  if (!sellerName) throw new ZatcaBuildError("Seller name is missing");
  const sellerVat = cleanText(s.seller.vat_number);
  if (!ZATCA_RULES.vatNumber.test(sellerVat)) throw new ZatcaBuildError("Seller VAT number is not 15 digits starting and ending with 3");
  for (const l of s.lines) {
    if (!l.vat_category) throw new ZatcaBuildError("Every line needs a VAT category");
    if (l.qty < 0 || l.rate < 0 || l.amount < 0) throw new ZatcaBuildError("Amounts are positive on every document type");
  }
  const totals = computeVatTotals(s.discount, s.lines);
  const { date, time } = issueDateTime(s.issuedAt);
  return { totals, issueDate: date, issueTime: time, sellerName, sellerVat, totalWithVat: money(totals.grandTotal), vatTotal: money(totals.vatTotal) };
}

function groupExemptions(s: ZatcaSnapshot, totals: VatTotals): Map<string, { code: string; reason: string } | null> {
  const out = new Map<string, { code: string; reason: string } | null>();
  for (const g of totals.groups) {
    if (g.category == null) continue;
    const key = groupKey(g.category, g.rate ?? 0);
    if (!(ZATCA_RULES.reasonRequiredCategories as readonly string[]).includes(g.category)) {
      out.set(key, null);
      continue;
    }
    const lines = s.lines.filter((l) => l.vat_category === g.category && groupKey(g.category!, l.vat_rate ?? 0) === key);
    const codes = [...new Set(lines.map((l) => cleanText(l.vat_exemption_code)).filter(Boolean))];
    if (codes.length === 0) throw new ZatcaBuildError(`Lines of category ${g.category} need an exemption reason code (VATEX-SA-...)`);
    if (codes.length > 1) throw new ZatcaBuildError(`Lines of category ${g.category} at one rate must share one exemption code`);
    const known = VATEX_CODES[codes[0]];
    if (known && known.category !== g.category) throw new ZatcaBuildError(`${codes[0]} is a category ${known.category} code, not ${g.category}`);
    const reason = g.reasons[0] ?? known?.reason ?? "";
    if (!reason) throw new ZatcaBuildError(`Exemption code ${codes[0]} needs a reason text`);
    out.set(key, { code: codes[0], reason: cleanText(reason) });
  }
  return out;
}

export type BuildOptions = {
  /** QR text; the QR reference is written only when given (it is computed after the hash). */
  qr?: string;
  /** The signed ext:UBLExtensions block (sign.ts), placed first inside the root. */
  ublExtensions?: string;
  /** false leaves out the XML declaration. */
  declaration?: boolean;
};

const ROOT_OPEN = `<Invoice xmlns="${NS.invoice}" xmlns:cac="${NS.cac}" xmlns:cbc="${NS.cbc}" xmlns:ext="${NS.ext}">`;

export function buildInvoiceXml(s: ZatcaSnapshot, opts: BuildOptions = {}): string {
  const f = invoiceFacts(s);
  const { totals } = f;
  const exemptions = groupExemptions(s, totals);
  const isNote = s.docType === "credit_note" || s.docType === "debit_note";
  const exemptionFor = (c: VatCategory, r: number) => exemptions.get(groupKey(c, r)) ?? null;

  const body = [
    txt("cbc:ProfileID", "reporting:1.0"),
    txt("cbc:ID", cleanText(s.ref)),
    txt("cbc:UUID", s.uuid.toLowerCase()),
    txt("cbc:IssueDate", f.issueDate),
    txt("cbc:IssueTime", f.issueTime),
    txt("cbc:InvoiceTypeCode", TYPE_CODE[s.docType], { name: invoiceTypeName(s.path) }),
    txt("cbc:DocumentCurrencyCode", ZATCA_RULES.currency),
    txt("cbc:TaxCurrencyCode", ZATCA_RULES.currency),
    isNote ? el("cac:BillingReference", null, el("cac:InvoiceDocumentReference", null, txt("cbc:ID", cleanText(s.originalRef)))) : null,
    el("cac:AdditionalDocumentReference", null, txt("cbc:ID", "ICV"), txt("cbc:UUID", String(s.icv))),
    additionalReference("PIH", s.previousHash),
    opts.qr ? additionalReference("QR", opts.qr) : null,
    el(
      "cac:Signature",
      null,
      txt("cbc:ID", "urn:oasis:names:specification:ubl:signature:Invoice"),
      txt("cbc:SignatureMethod", "urn:oasis:names:specification:ubl:dsig:enveloped:xades"),
    ),
    sellerParty(s.seller),
    buyerParty(s.buyer),
    s.supplyDate ? el("cac:Delivery", null, txt("cbc:ActualDeliveryDate", s.supplyDate)) : null,
    el("cac:PaymentMeans", null, txt("cbc:PaymentMeansCode", paymentMeansCode(s.path, s.paymentMeansCode)), isNote ? txt("cbc:InstructionNote", cleanText(s.reason)) : null),
    ...totals.groups
      .filter((g) => g.discount > 0 && g.category != null)
      .map((g) =>
        el(
          "cac:AllowanceCharge",
          null,
          txt("cbc:ChargeIndicator", "false"),
          txt("cbc:AllowanceChargeReason", "discount"),
          amount("cbc:Amount", g.discount),
          taxCategory(g.category!, g.rate ?? 0, null),
        ),
      ),
    el("cac:TaxTotal", null, amount("cbc:TaxAmount", totals.vatTotal)),
    el(
      "cac:TaxTotal",
      null,
      amount("cbc:TaxAmount", totals.vatTotal),
      ...totals.groups.map((g) =>
        el(
          "cac:TaxSubtotal",
          null,
          amount("cbc:TaxableAmount", g.taxable),
          amount("cbc:TaxAmount", g.vat),
          taxCategory(g.category!, g.rate ?? 0, exemptionFor(g.category!, g.rate ?? 0)),
        ),
      ),
    ),
    el(
      "cac:LegalMonetaryTotal",
      null,
      amount("cbc:LineExtensionAmount", totals.subtotal),
      amount("cbc:TaxExclusiveAmount", totals.taxableTotal),
      amount("cbc:TaxInclusiveAmount", totals.grandTotal),
      amount("cbc:AllowanceTotalAmount", totals.discount),
      amount("cbc:PrepaidAmount", 0),
      amount("cbc:PayableAmount", totals.grandTotal),
    ),
    ...s.lines.map((l, i) => {
      const net = toHalalas(l.amount);
      const lt = lineTaxTotal(net, totals.lineVat[i]);
      const name = cleanText(l.description);
      if (!name) throw new ZatcaBuildError(`Line ${i + 1} has no description`);
      return el(
        "cac:InvoiceLine",
        null,
        txt("cbc:ID", String(i + 1)),
        txt("cbc:InvoicedQuantity", decimal(l.qty), { unitCode: unitCode(l.uom) }),
        amount("cbc:LineExtensionAmount", net),
        el("cac:TaxTotal", null, amount("cbc:TaxAmount", lt.tax), amount("cbc:RoundingAmount", lt.rounding)),
        el(
          "cac:Item",
          null,
          txt("cbc:Name", name),
          el("cac:ClassifiedTaxCategory", null, txt("cbc:ID", l.vat_category!), txt("cbc:Percent", percent(l.vat_rate ?? 0)), el("cac:TaxScheme", null, txt("cbc:ID", "VAT"))),
        ),
        el("cac:Price", null, txt("cbc:PriceAmount", decimal(l.rate), { currencyID: ZATCA_RULES.currency })),
      );
    }),
  ];

  const decl = opts.declaration === false ? "" : `<?xml version="1.0" encoding="UTF-8"?>\n`;
  return `${decl}${ROOT_OPEN}${opts.ublExtensions ?? ""}${body.filter(Boolean).join("")}</Invoice>`;
}
