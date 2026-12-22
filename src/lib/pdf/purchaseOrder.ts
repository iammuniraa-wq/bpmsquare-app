import type { TenantEntity, TenantTaxConfig } from "@/lib/constants";
import type { CompanyInfo } from "@/lib/tenant";
import { CURRENCIES, DEFAULT_CURRENCY, isCurrencyCode } from "@/lib/currency";
import { esc, type FrameFonts } from "./frame";
import type { ResolvedPoPrint } from "./poPrint";

// The printed purchase order: A4 portrait, English with the Arabic company name and note. PURE -- the caller loads the
// data, the logo and the fonts (purchaseOrders/printServer.ts), so tests build the same HTML the PDF is made from.

export type PoPrintOrder = {
  ref: string;
  erp_id?: string | null;
  order_date: string | null;
  expected_date: string | null;
  terms?: string | null;
  currency?: string | null;
  delivery_terms?: string | null;
  payment_terms?: string | null;
  delivery_period?: string | null;
  discount?: number | null;
  other_charges?: number | null;
  tax_amount?: number | null;
  remarks?: string | null;
};
export type PoPrintLine = { qty: number; uom: string | null; code: string | null; description: string; rate: number; amount: number };
export type PoPrintVendor = { name: string; address?: string | null; city?: string | null; phone?: string | null; email?: string | null; vat?: string | null };
export type PoPrintBuyer = { name: string | null; email: string | null; phone: string | null };

export type PoPrintInput = {
  po: PoPrintOrder;
  lines: PoPrintLine[];
  vendor: PoPrintVendor | null;
  buyer: PoPrintBuyer | null;
  entity: TenantEntity | null;
  companyInfo: CompanyInfo;
  tenantName: string;
  logoDataUri: string | null;
  tax: TenantTaxConfig | null | undefined;
  currency: string;
  settings: ResolvedPoPrint;
  fonts: FrameFonts;
  /** A font with Arabic letters (the bundled Arimo has none). */
  arabicFonts: FrameFonts;
};

export type PoTotals = { subtotal: number; discount: number; vat: number; other: number; total: number; vatLabel: string };

const cents = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export function poTotals(po: PoPrintOrder, lines: PoPrintLine[], tax: TenantTaxConfig | null | undefined): PoTotals {
  const rate = Number(tax?.rate) || 0;
  const subtotal = cents(lines.reduce((s, l) => s + (Number(l.amount) || 0), 0));
  const discount = cents(Number(po.discount) || 0);
  const other = cents(Number(po.other_charges) || 0);
  const base = cents(subtotal - discount);
  const given = po.tax_amount === null || po.tax_amount === undefined ? null : Number(po.tax_amount);
  const vat = cents(given ?? (tax?.inclusive ? base - base / (1 + rate / 100) : (base * rate) / 100));
  return {
    subtotal, discount, vat, other,
    total: cents(base + other + (tax?.inclusive ? 0 : vat)),
    vatLabel: `${tax?.label || "VAT"}${rate ? ` ${rate}%` : ""}${tax?.inclusive ? " (included)" : ""}`,
  };
}

/** The vendor address on one line: an ERP address arrives with line breaks, and the city is not repeated when the address already holds it. */
export function vendorAddress(v: Pick<PoPrintVendor, "address" | "city"> | null | undefined): string {
  const parts = (v?.address ?? "").split(/\r?\n|,/).map((s) => s.trim()).filter(Boolean);
  const city = v?.city?.trim();
  if (city && !parts.some((p) => p.toLowerCase().includes(city.toLowerCase()))) parts.push(city);
  return parts.join(", ");
}

export function poNumber(po: Pick<PoPrintOrder, "ref" | "erp_id">): string {
  return po.erp_id || po.ref;
}

export function poMoney(n: number, currency: string): string {
  const decimals = isCurrencyCode(currency) ? CURRENCIES[currency].decimals : CURRENCIES[DEFAULT_CURRENCY].decimals;
  return (Number(n) || 0).toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

const qtyText = (n: number) => (Number(n) || 0).toLocaleString("en-US", { maximumFractionDigits: 3 });

function date(s: string | null | undefined): string {
  if (!s) return "";
  const d = new Date(`${s.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? s : d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
}

const multiline = (s: string) => esc(s).replace(/\r?\n/g, "<br>");

function companyAddress(e: TenantEntity | null, ci: CompanyInfo): string[] {
  const own = e?.address || "";
  if (own.trim()) return own.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  const structured = [[e?.building_number, e?.street].filter(Boolean).join(" "), e?.district, [e?.city, e?.postal_code].filter(Boolean).join(" "), e?.country]
    .map((s) => (s ?? "").trim()).filter(Boolean);
  return structured.length ? structured : (ci.address ?? "").split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
}

/** "Label: value" rows; a row without a value is not printed. */
function rows(list: [string, string | null | undefined][]): string {
  return list.filter(([, v]) => v).map(([k, v]) => `<div class="kv"><b>${esc(k)}:</b> <span dir="auto">${esc(v!)}</span></div>`).join("");
}

const face = (family: string, f: FrameFonts, format: string) => f
  ? `@font-face{font-family:"${family}";font-weight:400;src:url(${f.regular}) format("${format}");}@font-face{font-family:"${family}";font-weight:700;src:url(${f.bold}) format("${format}");}`
  : "";

const STACK = `"BpmArimo","PoArabic",Arial,"DejaVu Sans",sans-serif`;

const CSS = `*{box-sizing:border-box;}html,body{margin:0;padding:0;}
body{font-family:${STACK};font-size:8.5pt;line-height:1.35;color:#111;-webkit-print-color-adjust:exact;print-color-adjust:exact;}
table{border-collapse:collapse;width:100%;}
.top{display:flex;justify-content:space-between;align-items:flex-start;gap:5mm;}
.top>div{flex:1;min-width:0;}.top .logo{flex:0 0 40mm;text-align:center;}.top .logo img{max-width:40mm;max-height:26mm;object-fit:contain;}
.co-n{font-size:11pt;font-weight:700;}.co-ar{font-size:10.5pt;font-weight:700;text-align:left;}
.contact .h{font-weight:700;text-decoration:underline;margin-bottom:.8mm;}.kv{margin:0 0 .4mm;}
.note{margin-top:3mm;font-weight:700;}.note .ar{text-align:right;}
.cur{margin:2mm 0;font-weight:700;}
.vendor{margin:2mm 0 3mm;}.vendor .h{font-weight:700;}
.strip th,.strip td{border:.25mm solid #111;padding:1.2mm 1.6mm;text-align:center;}.strip th{background:#e9e9e9;font-size:8pt;}
.lines{margin-top:3mm;}.lines th,.lines td{border:.25mm solid #111;padding:1.1mm 1.4mm;vertical-align:top;}
.lines th{background:#e9e9e9;}.lines thead{display:table-header-group;}.lines tr{break-inside:avoid;}
.num{text-align:right;white-space:nowrap;}.ctr{text-align:center;}
.after{display:flex;gap:6mm;margin-top:3mm;break-inside:avoid;align-items:flex-start;}
.terms{flex:1;}.terms .h{font-weight:700;text-decoration:underline;}.terms ol{margin:1mm 0 0;padding-left:4.5mm;}.terms li{margin-bottom:.6mm;}
.totals{width:68mm;flex:0 0 68mm;}.totals td{border:.25mm solid #111;padding:1.1mm 1.6mm;}.totals tr.grand td{font-weight:700;background:#e9e9e9;}
.remarks{border:.25mm solid #111;min-height:13mm;padding:1.4mm 2mm;margin-top:3mm;break-inside:avoid;}
.gen{text-align:center;margin-top:3mm;font-style:italic;break-inside:avoid;}
.approvals{display:grid;grid-template-columns:repeat(3,1fr);gap:7mm 8mm;margin-top:8mm;break-inside:avoid;}
.ap{text-align:center;}.ap .nm{min-height:4.6mm;font-weight:700;}.ap .lb{border-top:.25mm solid #111;padding-top:.8mm;}`;

/** The document and the running header (title and page x of y) the browser draws on every page. */
export function buildPurchaseOrderHtml(i: PoPrintInput): { html: string; headerHtml: string; footerHtml: string } {
  const { po, lines, vendor, buyer, entity: e, companyInfo: ci, settings } = i;
  const number = poNumber(po);
  const totals = poTotals(po, lines, i.tax);
  const money = (n: number) => poMoney(n, i.currency);
  const name = e?.name || ci.name || i.tenantName;
  const phone = e?.phone || (ci.phones ?? []).map((p) => p.number).filter(Boolean).join(" / ") || ci.landline || "";
  const companyVat = e?.vat_number || e?.gstin || ci.gstin || "";
  const terms = po.terms?.trim() ? po.terms.split(/\r?\n/).map((t) => t.replace(/^\s*\d+[.)]\s*/, "").trim()).filter(Boolean) : settings.terms;

  const body = `<div class="top">
  <div>
    <div class="co-n" dir="auto">${esc(name)}</div>
    ${e?.name_ar ? `<div class="co-ar" dir="rtl" lang="ar">${esc(e.name_ar)}</div>` : ""}
    ${companyAddress(e, ci).map((l) => `<div dir="auto">${esc(l)}</div>`).join("")}
    ${rows([["C.R. No", e?.crn]])}
  </div>
  <div class="logo">${i.logoDataUri ? `<img src="${esc(i.logoDataUri)}" alt="">` : ""}</div>
  <div class="contact">
    <div class="h">Contact Details</div>
    ${rows([["Procurement Mobile", buyer?.phone], ["Tel", phone], ["Co. Email", e?.email || ci.email], ["Procurement", buyer?.name], ["Email", buyer?.email], ["VAT No", companyVat], ["P.O. Number", number]])}
  </div>
</div>
<div class="note"><div dir="auto">${multiline(settings.note)}</div>${settings.note_ar ? `<div class="ar" dir="rtl" lang="ar">${multiline(settings.note_ar)}</div>` : ""}</div>
<div class="cur">Currency : ${esc(i.currency)}</div>
<div class="vendor">
  <div class="h">To:</div>
  ${rows([["Vendor", vendor?.name], ["Address", vendorAddress(vendor)], ["Phone", vendor?.phone], ["Email", vendor?.email], ["Vendor VAT No", vendor?.vat]])}
</div>
<table class="strip">
  <thead><tr><th>P.O DATE</th><th>Delivery Terms</th><th>Date Of delivery</th><th>PAYMENT TERMS</th></tr></thead>
  <tbody><tr><td>${esc(date(po.order_date))}</td><td dir="auto">${esc(po.delivery_terms ?? "")}</td><td dir="auto">${esc(po.delivery_period || date(po.expected_date))}</td><td dir="auto">${esc(po.payment_terms ?? "")}</td></tr></tbody>
</table>
<table class="lines">
  <thead><tr><th>No</th><th>Qty</th><th>Unit</th><th>Code No#</th><th>DESCRIPTION</th><th>Unit Price</th><th>Total</th></tr></thead>
  <tbody>${lines.map((l, n) => `<tr><td class="ctr">${n + 1}</td><td class="num">${qtyText(l.qty)}</td><td class="ctr">${esc(l.uom ?? "")}</td><td dir="auto">${esc(l.code ?? "")}</td><td dir="auto">${multiline(l.description)}</td><td class="num">${money(l.rate)}</td><td class="num">${money(l.amount)}</td></tr>`).join("")}</tbody>
</table>
<div class="after">
  <div class="terms">${terms.length ? `<div class="h">Terms and conditions:</div><ol>${terms.map((t) => `<li dir="auto">${esc(t)}</li>`).join("")}</ol>` : ""}</div>
  <table class="totals"><tbody>
    <tr><td>SUBTOTAL</td><td class="num">${money(totals.subtotal)}</td></tr>
    <tr><td>Discount</td><td class="num">${money(totals.discount)}</td></tr>
    <tr><td>${esc(totals.vatLabel)}</td><td class="num">${money(totals.vat)}</td></tr>
    <tr><td>OTHER</td><td class="num">${money(totals.other)}</td></tr>
    <tr class="grand"><td>Total</td><td class="num">${money(totals.total)}</td></tr>
  </tbody></table>
</div>
<div class="remarks"><b>Remarks:</b> <span dir="auto">${multiline(po.remarks ?? "")}</span></div>
<div class="gen">${esc(settings.footer)}</div>
${settings.approvals.length ? `<div class="approvals">${settings.approvals.map((a) => `<div class="ap"><div class="nm" dir="auto">${esc(a.name)}</div><div class="lb" dir="auto">${esc(a.label)}</div></div>`).join("")}</div>` : ""}`;

  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(number)}</title><style>${face("BpmArimo", i.fonts, "woff2")}${face("PoArabic", i.arabicFonts, "truetype")}${CSS}</style></head><body>${body}</body></html>`;
  const headerHtml = `<style>${face("BpmArimo", i.fonts, "woff2")}.h{width:100%;position:relative;padding:5mm 12mm 0;font-family:"BpmArimo",Arial,sans-serif;color:#111;}.t{text-align:center;font-size:14pt;font-weight:700;letter-spacing:.4pt;}.p{position:absolute;right:12mm;top:6mm;font-size:8pt;}</style><div class="h"><div class="t">PURCHASE ORDER</div><div class="p">Page <span class="pageNumber"></span> of <span class="totalPages"></span></div></div>`;
  return { html, headerHtml, footerHtml: "<span></span>" };
}
