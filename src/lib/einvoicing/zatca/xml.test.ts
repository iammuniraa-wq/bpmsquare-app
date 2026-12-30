import { describe, expect, it } from "vitest";
import { c14nLite, findFirst, parseXml, textOf } from "./c14n";
import { hashedPart, NS } from "./hash";
import { SAMPLE_KINDS, sampleSnapshot } from "./samples";
import { TEST_SELLER } from "./testSupport";
import { ZATCA_UNVERIFIED } from "./unverified";
import {
  buildInvoiceXml, cleanText, decimal, invoiceFacts, issueDateTime, lineTaxTotal, money, paymentMeansCode, unitCode, ZatcaBuildError,
  type ZatcaSnapshot,
} from "./xml";

const ISSUED = new Date("2026-12-30T11:02:03Z");
const snap = (kind: (typeof SAMPLE_KINDS)[number] = "standard", patch: Partial<ZatcaSnapshot> = {}): ZatcaSnapshot => ({
  ...sampleSnapshot(kind, TEST_SELLER, ISSUED, 1),
  uuid: "3cf5ee18-ee25-44ea-a444-2c37ba7f28be",
  ...patch,
});

const cbc = (root: ReturnType<typeof parseXml>, local: string) =>
  findFirst(root, (e) => e.ns === NS.cbc && e.local === local);

describe("number and text helpers", () => {
  it("writes money with two decimals and quantities without exponent", () => {
    expect(money(0)).toBe("0.00");
    expect(money(5)).toBe("0.05");
    expect(money(123456)).toBe("1234.56");
    expect(money(-150)).toBe("-1.50");
    expect(() => money(1.5)).toThrow(ZatcaBuildError);
    expect(decimal(33)).toBe("33");
    expect(decimal(2.5)).toBe("2.5");
    expect(decimal(0.0000001)).toBe("0");
    expect(decimal(1234567.891)).toBe("1234567.891");
  });

  it("maps free-text units and strips characters XML cannot carry", () => {
    expect(unitCode("Nos")).toBe("PCE");
    expect(unitCode("kg")).toBe("KGM");
    expect(unitCode("Sq.M")).toBe("MTK");
    expect(unitCode("bag")).toBe("PCE");
    expect(unitCode("sqm")).toBe("MTK");
    expect(unitCode("HUR")).toBe("HUR");
    expect(unitCode(null)).toBe("PCE");
    expect(cleanText(" a\u0001b\r\nc ")).toBe("ab\nc");
  });

  it("issue time is Saudi time without a zone suffix (accepted by the sandbox, recheck on Simulation)", () => {
    expect(ZATCA_UNVERIFIED.issueTimeZone).toBe("riyadh-no-suffix");
    expect(issueDateTime("2026-12-30T22:15:09Z")).toEqual({ date: "2026-12-31", time: "01:15:09" });
  });

  it("payment means 10 for simplified, 30 for standard, unless the invoice names one (accepted by the sandbox)", () => {
    expect(paymentMeansCode("simplified")).toBe("10");
    expect(paymentMeansCode("standard")).toBe("30");
    expect(paymentMeansCode("standard", "42")).toBe("42");
  });

  it("line VAT is on the line net before the document discount; rounding amount = net + VAT (accepted by the sandbox)", () => {
    expect(ZATCA_UNVERIFIED.lineVatBasis).toBe("line-net-before-document-discount");
    expect(lineTaxTotal(9900, 1485)).toEqual({ tax: 1485, rounding: 11385 });
  });
});

describe("buildInvoiceXml", () => {
  it("builds all six compliance documents", () => {
    for (const kind of SAMPLE_KINDS) {
      const xml = buildInvoiceXml(snap(kind));
      const root = parseXml(xml);
      expect(root.ns).toBe(NS.invoice);
      const code = cbc(root, "InvoiceTypeCode")!;
      expect(textOf(code)).toBe(kind.endsWith("credit") ? "381" : kind.endsWith("debit") ? "383" : "388");
      expect(code.attrs[0].value).toBe(kind.startsWith("standard") ? "0100000" : "0200000");
      expect(xml.includes("<cac:BillingReference>")).toBe(kind.includes("_"));
      expect(xml.includes("<cbc:InstructionNote>")).toBe(kind.includes("_"));
      expect(xml.includes("<cac:Delivery>")).toBe(kind.startsWith("standard"));
    }
  });

  it("gives byte-identical output for the same snapshot", () => {
    const s = snap("simplified_credit");
    expect(buildInvoiceXml(s)).toBe(buildInvoiceXml(JSON.parse(JSON.stringify(s))));
  });

  it("is canonical by construction: c14n of the body is the body, and the hashed part is the body minus the signature", () => {
    for (const kind of SAMPLE_KINDS) {
      const s = snap(kind, { lines: [...snap(kind).lines, { description: "R&D <\"quoted\"> 'x' > ü مرحبا", qty: 1.5, rate: 2, amount: 3, vat_category: "S", vat_rate: 15 }] });
      const body = buildInvoiceXml(s, { declaration: false });
      expect(c14nLite(body)).toBe(body);
      const withQr = buildInvoiceXml(s, { declaration: false, qr: "QUJD" });
      const expected = body.replace(/<cac:Signature>.*?<\/cac:Signature>/, "");
      expect(hashedPart(withQr)).toBe(expected);
    }
  });

  it("writes the totals of totals.ts: discount per VAT group, two tax totals, monetary totals", () => {
    const s = snap("standard", {
      discount: { discount_type: "fixed", discount_fixed: 10 },
      lines: [
        { description: "A", qty: 2, rate: 50, amount: 100, vat_category: "S", vat_rate: 15 },
        { description: "B", qty: 1, rate: 100, amount: 100, vat_category: "Z", vat_rate: 0, vat_exemption_code: "VATEX-SA-32" },
      ],
    });
    const xml = buildInvoiceXml(s);
    expect(xml.match(/<cac:AllowanceCharge>/g)?.length).toBe(2);
    expect(xml).toContain(`<cbc:AllowanceTotalAmount currencyID="SAR">10.00</cbc:AllowanceTotalAmount>`);
    expect(xml).toContain(`<cbc:TaxExclusiveAmount currencyID="SAR">190.00</cbc:TaxExclusiveAmount>`);
    // 15% of 95.00 = 14.25
    expect(xml).toContain(`<cac:TaxTotal><cbc:TaxAmount currencyID="SAR">14.25</cbc:TaxAmount></cac:TaxTotal>`);
    expect(xml).toContain(`<cbc:TaxInclusiveAmount currencyID="SAR">204.25</cbc:TaxInclusiveAmount>`);
    expect(xml).toContain(`<cbc:TaxExemptionReasonCode>VATEX-SA-32</cbc:TaxExemptionReasonCode><cbc:TaxExemptionReason>Export of goods</cbc:TaxExemptionReason>`);
    expect(xml).toContain(`<cbc:ID schemeAgencyID="6" schemeID="UN/ECE 5305">S</cbc:ID><cbc:Percent>15.00</cbc:Percent>`);
    const f = invoiceFacts(s);
    expect([f.totalWithVat, f.vatTotal]).toEqual(["204.25", "14.25"]);
  });

  it("writes the seller and buyer blocks in UBL order, Arabic seller name first", () => {
    const xml = buildInvoiceXml(snap("standard"));
    expect(xml).toContain(`<cbc:ID schemeID="CRN">1010010000</cbc:ID>`);
    expect(xml).toContain(`<cbc:RegistrationName>${TEST_SELLER.name_ar}</cbc:RegistrationName>`);
    expect(xml).toMatch(/<cbc:StreetName>Prince Sultan<\/cbc:StreetName><cbc:BuildingNumber>2322<\/cbc:BuildingNumber><cbc:CitySubdivisionName>/);
    expect(xml).toContain(`<cbc:CompanyID>399999999800003</cbc:CompanyID>`);
    const order = ["cbc:ProfileID", "cbc:UUID", "cbc:IssueTime", "cbc:TaxCurrencyCode", "<cbc:ID>ICV", "<cbc:ID>PIH", "cac:Signature>", "cac:AccountingSupplierParty", "cac:AccountingCustomerParty", "cac:Delivery", "cac:PaymentMeans", "cac:TaxTotal", "cac:LegalMonetaryTotal", "cac:InvoiceLine"];
    const pos = order.map((t) => xml.indexOf(t));
    expect(pos.every((p, i) => p > 0 && (i === 0 || p > pos[i - 1]))).toBe(true);
  });

  it("writes an empty customer block for a simplified invoice without buyer", () => {
    expect(buildInvoiceXml(snap("simplified"))).toContain("<cac:AccountingCustomerParty></cac:AccountingCustomerParty>");
  });

  it("refuses snapshots ZATCA would reject outright", () => {
    expect(() => buildInvoiceXml(snap("standard", { supplyDate: null }))).toThrow(/supply date/);
    expect(() => buildInvoiceXml(snap("standard_credit", { originalRef: null }))).toThrow(/names the invoice|name the invoice/);
    expect(() => buildInvoiceXml(snap("simplified_debit", { reason: " " }))).toThrow(/reason/);
    expect(() => buildInvoiceXml(snap("standard", { buyer: null }))).toThrow(/buyer/);
    expect(() => buildInvoiceXml(snap("standard", { icv: 0 }))).toThrow(/counter/);
    expect(() => buildInvoiceXml(snap("standard", { previousHash: "abc" }))).toThrow(/Previous hash/);
    expect(() => buildInvoiceXml(snap("standard", { path: "simplified" }))).toThrow(/disagree/);
    expect(() => buildInvoiceXml(snap("standard", { seller: { ...TEST_SELLER, vat_number: "123" } }))).toThrow(/VAT/);
    expect(() => buildInvoiceXml(snap("standard", { builderVersion: 99 }))).toThrow(/builder/);
    const z = { description: "Z", qty: 1, rate: 1, amount: 1, vat_category: "Z" as const, vat_rate: 0 };
    expect(() => buildInvoiceXml(snap("standard", { lines: [z] }))).toThrow(/exemption reason code/);
    expect(() => buildInvoiceXml(snap("standard", { lines: [{ ...z, vat_exemption_code: "VATEX-SA-29" }] }))).toThrow(/category E code/);
    expect(() => buildInvoiceXml(snap("standard", { lines: [{ ...z, vat_exemption_code: "VATEX-SA-32" }, { ...z, vat_exemption_code: "VATEX-SA-33" }] }))).toThrow(/share one/);
    expect(() => buildInvoiceXml(snap("standard", { lines: [{ ...z, amount: -1, vat_exemption_code: "VATEX-SA-32" }] }))).toThrow(/positive/);
  });
});
