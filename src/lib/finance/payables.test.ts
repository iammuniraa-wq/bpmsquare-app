import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ACCOUNT_ROLES } from "./roles";
import { DEFAULT_RULES } from "./post/defaultRules";
import type { PostingRule } from "./post/rules";
import { addDays, billTotals, buildBill, type BillIn, type BillLineIn } from "./post/build/bill";
import { buildSupplierPayment } from "./post/build/payment";
import { billMatch, matchLine } from "./match";

const roles = Object.fromEntries(ACCOUNT_ROLES.map((r) => [r, `acc-${r}`]));
const rules: PostingRule[] = DEFAULT_RULES.map((r, i) => ({ id: `r${i}`, event: r.event, amount_key: r.amount_key, side: r.side, role: r.role, account_id: null, match: r.match ?? {}, seq: r.seq ?? 0, active: true }));
const set = { rules, roles };
const sum = (lines: { debit: number; credit: number }[], k: "debit" | "credit") => Math.round(lines.reduce((s, l) => s + l[k], 0) * 100) / 100;
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

const bill = (over: Partial<BillIn> = {}): BillIn => ({ id: "b1", ref: "BILL-000001", kind: "bill", supplier_id: "s1", bill_date: "2027-01-10", due_date: null, vat_treatment: "domestic", entity_id: null, ...over });
const line = (over: Partial<BillLineIn> = {}): BillLineIn => ({ amount: 1000, vat_category: "S", vat_rate: 15, expense_account_id: null, cost_centre_id: null, project_id: null, description: "Cement", ...over });
const opts = { vatOn: true, currency: "SAR", decimals: 2, dueDays: 30 };

describe("three-way match", () => {
  const tol = { qty_pct: 0, price_pct: 2 };
  it("a line without an order has nothing to match", () => expect(matchLine({ poLineId: null, qty: 5, rate: 10 }, tol)).toBe("none"));
  it("matches when billed quantity fits what was received and the price is within tolerance", () => {
    expect(matchLine({ poLineId: "l", qty: 10, rate: 101, poRate: 100, received: 10, billedBefore: 0, stockItem: true }, tol)).toBe("ok");
  });
  it("flags more than received, a price outside tolerance, and a stock item with nothing received", () => {
    expect(matchLine({ poLineId: "l", qty: 6, rate: 100, poRate: 100, received: 10, billedBefore: 5, stockItem: true }, tol)).toBe("qty_over");
    expect(matchLine({ poLineId: "l", qty: 1, rate: 103, poRate: 100, received: 10, billedBefore: 0 }, tol)).toBe("price_diff");
    expect(matchLine({ poLineId: "l", qty: 1, rate: 100, poRate: 100, received: 0, stockItem: true }, tol)).toBe("no_receipt");
  });
  it("a bill is matched only when every order line is", () => {
    expect(billMatch(["none", "none"])).toBe("none");
    expect(billMatch(["ok", "none"])).toBe("matched");
    expect(billMatch(["ok", "price_diff"])).toBe("mismatch");
  });
});

describe("supplier bill posting", () => {
  it("debits expense and input VAT, credits payables with a negative open item due on the terms", () => {
    const out = buildBill(bill(), [line(), line({ amount: 500, vat_category: "Z", vat_rate: 0 })], set, opts);
    if ("error" in out) throw new Error(out.error);
    expect(out.event).toBe("bill.post");
    expect(sum(out.lines, "debit")).toBe(1650);
    expect(sum(out.lines, "credit")).toBe(1650);
    expect(out.lines.find((l) => l.account_id === "acc-vat_input")?.debit).toBe(150);
    expect(out.lines.find((l) => l.account_id === "acc-ap")).toMatchObject({ credit: 1650, party_type: "supplier", party_id: "s1" });
    expect(out.items[0]).toMatchObject({ control: "ap", amount: -1650, doc_type: "supplier_bill", due_date: "2027-02-09" });
    expect(out.tax.map((t) => t.direction)).toEqual(["input", "input"]);
  });
  it("uses the line's own expense account when given", () => {
    const out = buildBill(bill(), [line({ expense_account_id: "acc-rent", vat_category: "E", vat_rate: 0 })], set, opts);
    if ("error" in out) throw new Error(out.error);
    expect(out.lines.find((l) => l.account_id === "acc-rent")?.debit).toBe(1000);
  });
  it("reverse charge: VAT both ways, nothing of it owed to the supplier", () => {
    const out = buildBill(bill({ vat_treatment: "reverse_charge" }), [line()], set, opts);
    if ("error" in out) throw new Error(out.error);
    expect(out.totals.total).toBe(1000);
    expect(out.lines.find((l) => l.account_id === "acc-vat_output")?.credit).toBe(150);
    expect(out.lines.find((l) => l.account_id === "acc-ap")?.credit).toBe(1000);
    expect(sum(out.lines, "debit")).toBe(sum(out.lines, "credit"));
  });
  it("import VAT paid at customs is not on the supplier's bill", () => {
    expect(billTotals([line()], "import_customs", true, 2)).toMatchObject({ vat: 0, total: 1000 });
  });
  it("a supplier credit is the mirror: a positive open item and negative tax lines", () => {
    const out = buildBill(bill({ kind: "credit" }), [line()], set, opts);
    if ("error" in out) throw new Error(out.error);
    expect(out.event).toBe("bill.credit");
    expect(out.lines.find((l) => l.account_id === "acc-ap")?.debit).toBe(1150);
    expect(out.items[0]).toMatchObject({ amount: 1150, doc_type: "supplier_credit" });
    expect(out.tax[0].vat_base).toBe(-150);
  });
  it("refuses an empty bill", () => {
    expect(buildBill(bill(), [], set, opts)).toEqual({ error: "The bill has no lines" });
    expect(addDays("2027-01-31", 1)).toBe("2027-02-01");
  });
});

describe("supplier payment", () => {
  it("debits payables and charges, credits the bank with both; the open item is positive", () => {
    const out = buildSupplierPayment({ partyId: "s1", amount: 1150, charges: 10, bankLedgerAccountId: "acc-bank1", currency: "SAR", description: null, decimals: 2 }, set);
    if ("error" in out) throw new Error(out.error);
    expect(out.lines.find((l) => l.account_id === "acc-bank1")?.credit).toBe(1160);
    expect(out.lines.find((l) => l.account_id === "acc-ap")?.debit).toBe(1150);
    expect(out.items[0]).toMatchObject({ control: "ap", amount: 1150 });
  });
});

describe("payables wiring", () => {
  it("is on every surface a new object needs", () => {
    expect(read("src/lib/api/listSources.ts")).toContain("supplier_bills: {");
    expect(read("src/app/api/v1/_auth.ts")).toContain('"supplier-bills"');
    expect(read("mcp-server/mcp.json")).toContain('"list_supplier_bills"');
    expect(read("src/lib/globalSearch.ts")).toContain('type: "supplier_bill"');
    expect(read("src/lib/novaAccess.ts")).toContain("supplier_bills:");
    expect(read("src/components/NovaInbox.tsx")).toContain("supplier_bills: ROUTES.supplierBill");
    expect(read("src/app/(app)/administration/change-history/ChangeHistoryClient.tsx")).toContain('"supplier_bills"');
    expect(read("src/app/(app)/finance/payables/bills/[id]/page.tsx")).toContain('<NovaTimelineSlot objectType="supplier_bills"');
    expect(read("src/app/(app)/finance/payables/bills/[id]/page.tsx")).toContain('<DocumentFlowSlot kind="supplier_bill"');
  });
  it("a purchase order the ERP keeps cannot be billed here", () => {
    expect(read("src/lib/finance/bills.ts")).toMatch(/source === "d365"\) return fail\("The ERP keeps this purchase order/);
    expect(read("src/app/api/finance/supplier-bills/route.ts")).toMatch(/source === "d365"\) return bad\("The ERP keeps this purchase order/);
  });
  it("a supplier payment needs the Payables area and a receipt the Receivables area", () => {
    const src = read("src/app/api/finance/payments/route.ts");
    expect(src).toContain('ctx.areas.includes(out ? "payables" : "receivables")');
    expect(src).toContain("ctx.areas.includes(paymentArea(dir))");
  });
});
