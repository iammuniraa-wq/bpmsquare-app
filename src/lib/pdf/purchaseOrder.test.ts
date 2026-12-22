import { describe, it, expect } from "vitest";
import fs from "node:fs";
import { buildPurchaseOrderHtml, poTotals, vendorAddress, type PoPrintInput, type PoPrintLine } from "./purchaseOrder";
import { PO_PRINT_DEFAULTS, PO_PRINT_LIMITS, resolvePoPrint, sanitizePoPrint } from "./poPrint";
import { PDF_TIPS } from "./tips";
import { tipTextProblems } from "@/lib/infoTip";
import { cleanPoCommercial, withoutEmpty } from "@/lib/purchaseOrders/commercial";

const vat15 = { label: "VAT", rate: 15, inclusive: false };
const line = (over: Partial<PoPrintLine> = {}): PoPrintLine => ({ qty: 4, uom: "Ea", code: "RM-001", description: "Steel strand", rate: 250, amount: 1000, ...over });
const input = (over: Partial<PoPrintInput> = {}): PoPrintInput => ({
  po: { ref: "PO-2026-0001", order_date: "2026-08-31", expected_date: "2026-09-15" },
  lines: [line(), line({ amount: 1234.5 })],
  vendor: { name: "Gulf Steel", vat: "300000000000003" },
  buyer: null,
  entity: { id: "e1", name: "Precast Co", short_name: "PC", name_ar: "شركة الخرسانة", is_default: true, address: "Dammam\nP.O. Box 1", crn: "2051", vat_number: "3054" },
  companyInfo: {},
  tenantName: "Precast Co",
  logoDataUri: null,
  tax: vat15,
  currency: "SAR",
  settings: resolvePoPrint(undefined),
  fonts: null,
  arabicFonts: null,
  ...over,
});

describe("purchase order totals", () => {
  it("adds VAT on the discounted subtotal, then other charges", () => {
    expect(poTotals({ ...input().po, discount: 234.5, other_charges: 50 }, input().lines, vat15))
      .toEqual({ subtotal: 2234.5, discount: 234.5, vat: 300, other: 50, total: 2350, vatLabel: "VAT 15%" });
  });
  it("uses the order's own tax amount when it has one", () => {
    expect(poTotals({ ...input().po, tax_amount: 10 }, [line()], vat15)).toMatchObject({ vat: 10, total: 1010 });
  });
  it("does not add an inclusive tax again, and invents none without a setting", () => {
    expect(poTotals(input().po, [line({ amount: 115 })], { label: "VAT", rate: 15, inclusive: true })).toMatchObject({ vat: 15, total: 115 });
    expect(poTotals(input().po, [line()], undefined)).toMatchObject({ vat: 0, total: 1000, vatLabel: "VAT" });
  });
});

describe("purchase order HTML", () => {
  const body = (over: Partial<PoPrintInput> = {}) => buildPurchaseOrderHtml(input(over)).html;

  it("prints the ERP number when there is one, else the ref", () => {
    expect(body()).toContain("<b>P.O. Number:</b> <span dir=\"auto\">PO-2026-0001</span>");
    const erp = body({ po: { ...input().po, erp_id: "PCB-000123" } });
    expect(erp).toContain("PCB-000123");
    expect(erp).not.toContain("PO-2026-0001");
  });

  it("formats money and falls back to the expected date for the delivery period", () => {
    expect(body()).toContain("2,569.68");
    expect(body()).toContain(new Date(Date.UTC(2026, 8, 15)).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }));
    expect(body({ po: { ...input().po, delivery_period: "Month of August 2026" } })).toContain("Month of August 2026");
  });

  it.each([0, 3, 6])("prints %i approval boxes", (n) => {
    const approvals = Array.from({ length: n }, (_, i) => ({ label: `L${i} Approved`, name: `Name ${i}` }));
    const html = body({ settings: resolvePoPrint({ approvals }) });
    expect(html.match(/class="ap"/g)?.length ?? 0).toBe(n);
    expect(html.includes('class="approvals"')).toBe(n > 0);
  });

  it("escapes every value that came from data", () => {
    const x = '<img src=x onerror="a()">';
    const html = body({
      po: { ...input().po, erp_id: x, delivery_terms: x, payment_terms: x, delivery_period: x, remarks: x, terms: x },
      lines: [line({ description: x, code: x, uom: x })],
      vendor: { name: x, address: x, city: x, phone: x, email: x, vat: x },
      buyer: { name: x, email: x, phone: x },
      settings: resolvePoPrint({ note: x, note_ar: x, footer: x, approvals: [{ label: x, name: x }] }),
      currency: x,
      logoDataUri: null,
    });
    expect(html).not.toContain("<img src=x");
  });

  it("sets the Arabic company name and note right to left, and the order's own terms replace the standard ones", () => {
    const html = body({ settings: resolvePoPrint({ note_ar: "يجب ذكر رقم أمر الشراء" }), po: { ...input().po, terms: "1. Only this term" } });
    expect(html).toContain('<div class="co-ar" dir="rtl" lang="ar">شركة الخرسانة</div>');
    expect(html).toContain('<div class="ar" dir="rtl" lang="ar">يجب ذكر');
    expect(html).toContain('<li dir="auto">Only this term</li>');
    expect(html).not.toContain(PO_PRINT_DEFAULTS.terms[0]);
  });

  it("repeats the title and page numbers on every page", () => {
    const { headerHtml } = buildPurchaseOrderHtml(input());
    expect(headerHtml).toContain("PURCHASE ORDER");
    expect(headerHtml).toContain('class="pageNumber"');
    expect(headerHtml).toContain('class="totalPages"');
  });

  const out = process.env.PDF_SAMPLES_DIR;
  it.skipIf(!out)("renders a sample PDF", async () => {
    const { renderPdf } = await import("./renderPdf");
    const font = (f: string) => `data:font/ttf;base64,${fs.readFileSync(`public/fonts/${f}`).toString("base64")}`;
    const { FRAME_FONTS } = await import("./frameServer");
    const doc = buildPurchaseOrderHtml(input({
      lines: Array.from({ length: 60 }, (_, i) => line({ description: `Item ${i + 1}` })),
      fonts: FRAME_FONTS,
      arabicFonts: { regular: font("DejaVuSans.ttf"), bold: font("DejaVuSans-Bold.ttf") },
      settings: resolvePoPrint({ approvals: Array.from({ length: 6 }, (_, i) => ({ label: `L${i} Approved`, name: `Name ${i}` })), note_ar: "يجب ذكر رقم أمر الشراء" }),
    }));
    const pdf = await renderPdf({ source: { kind: "html", html: doc.html }, margin: { top: "0", bottom: "0", left: "0", right: "0" }, settle: true,
      frame: { pageFormat: "A4", marginsMm: { top: 17, right: 12, bottom: 10, left: 12 }, headerHtml: doc.headerHtml, footerHtml: doc.footerHtml } });
    fs.writeFileSync(`${out}/purchase-order.pdf`, pdf);
  }, 60000);
});

describe("purchase order print settings", () => {
  it("cuts to the limits and drops empty rows", () => {
    const s = sanitizePoPrint({
      note: "x".repeat(400), terms: [...Array(12).fill("t".repeat(400)), " "], junk: 1,
      approvals: [{ label: " ", name: "" }, ...Array(8).fill({ label: "l".repeat(60), name: "n".repeat(90) })],
    })!;
    expect(s.note).toHaveLength(PO_PRINT_LIMITS.note);
    expect(s.terms).toHaveLength(10);
    expect(s.terms![0]).toHaveLength(300);
    expect(s.approvals).toHaveLength(6);
    expect(s.approvals![0].label).toHaveLength(40);
    expect(s.approvals![0].name).toHaveLength(60);
    expect(s).not.toHaveProperty("junk");
  });
  it("stores nothing for an empty form and prints the defaults", () => {
    expect(sanitizePoPrint({ note: " ", terms: [""], approvals: [] })).toBeNull();
    expect(resolvePoPrint(null)).toEqual({ note: PO_PRINT_DEFAULTS.note, note_ar: "", terms: [...PO_PRINT_DEFAULTS.terms], footer: PO_PRINT_DEFAULTS.footer, approvals: [] });
  });
  it("keeps the InfoTip texts short", () => {
    for (const k of ["poNote", "poTerms", "poFooter", "poApprovals"] as const) expect(tipTextProblems(PDF_TIPS[k])).toEqual([]);
  });
});

describe("purchase order commercial fields", () => {
  it("returns only the keys sent, cleared values as null", () => {
    expect(cleanPoCommercial({ delivery_terms: " DAP ", discount: "1,234.5", currency: "sar", remarks: "", other: 1 }))
      .toEqual({ ok: true, patch: { delivery_terms: "DAP", discount: 1234.5, currency: "SAR", remarks: null } });
  });
  it("refuses a negative amount, a bad currency and an over-long text", () => {
    expect(cleanPoCommercial({ discount: -1 }).ok).toBe(false);
    expect(cleanPoCommercial({ currency: "riyal" }).ok).toBe(false);
    expect(cleanPoCommercial({ payment_terms: "x".repeat(201) }).ok).toBe(false);
  });
  it("leaves empty values out of an insert, so a create works while the columns are missing", () => {
    expect(withoutEmpty({ delivery_terms: null, buyer_id: null })).toEqual({});
  });
});

describe("vendorAddress", () => {
  it("puts an ERP address on one line and does not repeat the city", () => {
    expect(vendorAddress({ address: "Street Dammam\nSAU", city: "Dammam" })).toBe("Street Dammam, SAU");
    expect(vendorAddress({ address: "Al-Jabal St.", city: "Al-Jubail" })).toBe("Al-Jabal St., Al-Jubail");
    expect(vendorAddress({ address: null, city: "Al-Jubail" })).toBe("Al-Jubail");
    expect(vendorAddress(null)).toBe("");
  });
});
