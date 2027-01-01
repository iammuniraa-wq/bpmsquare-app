import { describe, expect, it } from "vitest";
import { invoiceAmounts } from "./amounts";

// Pin (design 8.1, written before any caller changed): a workspace with neither e-invoicing nor Finance VAT owes the stored
// total. The lines route stores total = sum of line amounts, and the page's balance due is total - paid, whatever the
// header discount says. Three fixtures: no discount, percent, fixed.
const lines = [{ amount: 600, vat_category: null, vat_rate: null }, { amount: 400, vat_category: null, vat_rate: null }];

describe("invoice amounts without VAT (today's behaviour)", () => {
  it("no discount: owes the total", () => {
    expect(invoiceAmounts({ total: 1000, discount_type: "pct", discount_pct: 0, discount_fixed: 0 }, lines, { vat: false })).toMatchObject({ gross: 1000, receivable: 1000, discount: 0, vat: 0 });
  });
  it("percent discount: still owes the stored total", () => {
    expect(invoiceAmounts({ total: 1000, discount_type: "pct", discount_pct: 10, discount_fixed: 0 }, lines, { vat: false })).toMatchObject({ gross: 1000, receivable: 1000 });
  });
  it("fixed discount: still owes the stored total", () => {
    expect(invoiceAmounts({ total: 1000, discount_type: "fixed", discount_pct: 0, discount_fixed: 150 }, lines, { vat: false })).toMatchObject({ gross: 1000, receivable: 1000 });
  });
});

describe("invoice amounts with VAT", () => {
  const vatLines = [{ amount: 600, vat_category: "S" as const, vat_rate: 15 }, { amount: 400, vat_category: "S" as const, vat_rate: 15 }];
  it("applies the header discount before VAT, as the tax invoice does", () => {
    const a = invoiceAmounts({ total: 1000, discount_type: "pct", discount_pct: 10 }, vatLines, { vat: true });
    expect(a).toMatchObject({ net: 1000, discount: 100, taxable: 900, vat: 135, gross: 1035, receivable: 1035 });
    expect(a.perLine).toEqual([540, 360]);
  });
  it("takes retention and advance recovery off what the customer owes", () => {
    const a = invoiceAmounts({ total: 1000, retention_held: 50, advance_recovered: 100 }, vatLines, { vat: true });
    expect(a.receivable).toBe(1150 - 150);
  });
});
