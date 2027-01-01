import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ACCOUNT_ROLES } from "./roles";
import { DEFAULT_RULES } from "./post/defaultRules";
import type { PostingRule } from "./post/rules";
import { buildInvoice, invoiceKind, type InvoiceSnapshot } from "./post/build/invoice";
import { allocateOldestFirst, buildReceipt } from "./post/build/payment";
import { financeRefusalText, isFinanceRefusal } from "./errors";
import { lineVatEnabled } from "@/lib/einvoicing/gate";

const roles = Object.fromEntries(ACCOUNT_ROLES.map((r) => [r, `acc-${r}`]));
const rules: PostingRule[] = DEFAULT_RULES.map((r, i) => ({ id: `r${i}`, event: r.event, amount_key: r.amount_key, side: r.side, role: r.role, account_id: null, match: r.match ?? {}, seq: r.seq ?? 0, active: true }));
const set = { rules, roles };
const totals = (lines: { debit: number; credit: number }[]) => ({
  debit: Math.round(lines.reduce((s, l) => s + l.debit, 0) * 100) / 100,
  credit: Math.round(lines.reduce((s, l) => s + l.credit, 0) * 100) / 100,
});

const snap = (over: Partial<InvoiceSnapshot["invoice"]> = {}, lines: InvoiceSnapshot["lines"] = [], vat = true): InvoiceSnapshot => ({
  invoice: {
    id: "inv-1", ref: "INV-0001", account_id: "acct-1", entity_id: null, status: "sent", total: lines.reduce((s, l) => s + Number(l.amount), 0),
    discount_type: "pct", discount_pct: 0, discount_fixed: 0, issued_at: "2027-02-01T10:00:00Z", created_at: "2027-02-01T09:00:00Z", due_date: "2027-03-03",
    ...over,
  },
  lines, vat, books: { go_live_date: "2027-01-01", base_currency: "SAR" }, decimals: 2, actorId: null,
});

describe("invoice posting (F2)", () => {
  it("acceptance 2: two standard-rated lines with a 10% header discount balance and equal the printed total", () => {
    const s = snap({ discount_pct: 10 }, [
      { amount: 1000, vat_category: "S", vat_rate: 15, description: "Panels" },
      { amount: 500, vat_category: "S", vat_rate: 15, description: "Transport" },
    ]);
    const b = buildInvoice(s, set);
    if (!("lines" in b)) throw new Error(JSON.stringify(b));
    const t = totals(b.lines);
    expect(t.debit).toBe(t.credit);
    // 1500 - 10% = 1350 taxable, 202.50 VAT, 1552.50 receivable
    expect(b.lines.find((l) => l.account_id === roles.ar)!.debit).toBe(1552.5);
    expect(b.lines.find((l) => l.account_id === roles.vat_output)!.credit).toBe(202.5);
    expect(b.lines.filter((l) => l.account_id === roles.revenue).reduce((s2, l) => s2 + l.credit, 0)).toBe(1350);
    expect(b.items[0]).toMatchObject({ control: "ar", amount: 1552.5, doc_type: "invoice", due_date: "2027-03-03" });
    expect(b.tax).toHaveLength(1);
  });
  it("posts without VAT lines when the books charge none, at the stored total", () => {
    const b = buildInvoice(snap({ total: 800 }, [{ amount: 800, vat_category: null, vat_rate: null }], false), set);
    if (!("lines" in b)) throw new Error(JSON.stringify(b));
    expect(b.lines.some((l) => l.account_id === roles.vat_output)).toBe(false);
    expect(totals(b.lines)).toEqual({ debit: 800, credit: 800 });
    expect(b.tax).toEqual([]);
  });
  it("turns a credit note into a negative open item on the returns account", () => {
    const b = buildInvoice(snap({ einvoice_doc_type: "credit_note", original_invoice_id: "inv-0" }, [{ amount: 100, vat_category: "S", vat_rate: 15 }]), set);
    if (!("lines" in b)) throw new Error(JSON.stringify(b));
    expect(b.event).toBe("credit_note.issue");
    expect(b.items[0].amount).toBe(-115);
    expect(b.lines.find((l) => l.account_id === roles.ar)!.credit).toBe(115);
    expect(b.lines.find((l) => l.account_id === roles.sales_returns)!.debit).toBe(100);
    expect(b.tax[0].vat_base).toBe(-15);
  });
  it("skips drafts, cancelled and pre-go-live invoices and refuses foreign currency", () => {
    expect(buildInvoice(snap({ status: "draft" }, [{ amount: 1, vat_category: "S", vat_rate: 15 }]), set)).toHaveProperty("skip");
    expect(buildInvoice(snap({ status: "cancelled" }, [{ amount: 1, vat_category: "S", vat_rate: 15 }]), set)).toHaveProperty("skip");
    expect(buildInvoice(snap({ issued_at: "2026-12-30T00:00:00Z" }, [{ amount: 1, vat_category: "S", vat_rate: 15 }]), set)).toHaveProperty("skip");
    expect(buildInvoice(snap({ currency: "USD" }, [{ amount: 1, vat_category: "S", vat_rate: 15 }]), set)).toHaveProperty("error");
  });
  it("names the document kind from the e-invoice type", () => {
    expect(invoiceKind(null)).toBe("invoice");
    expect(invoiceKind("debit_note")).toBe("debit_note");
    expect(invoiceKind("credit_note")).toBe("credit_note");
  });
});

describe("receipts (F2)", () => {
  it("debits the bank with what arrived, charges with the rest, credits receivables with the whole amount", () => {
    const r = buildReceipt({ partyId: "acct-1", amount: 1000, charges: 15, bankLedgerAccountId: "acc-bank-1", currency: "SAR", description: null, decimals: 2 }, set);
    if (!("lines" in r)) throw new Error(r.error);
    expect(r.lines.find((l) => l.account_id === "acc-bank-1")!.debit).toBe(985);
    expect(r.lines.find((l) => l.account_id === roles.bank_charges)!.debit).toBe(15);
    expect(r.lines.find((l) => l.account_id === roles.ar)!.credit).toBe(1000);
    expect(r.items[0].amount).toBe(-1000);
  });
  it("refuses zero amounts and charges that swallow the receipt", () => {
    expect(buildReceipt({ partyId: "a", amount: 0, charges: 0, bankLedgerAccountId: "b", currency: "SAR", description: null, decimals: 2 }, set)).toHaveProperty("error");
    expect(buildReceipt({ partyId: "a", amount: 10, charges: 10, bankLedgerAccountId: "b", currency: "SAR", description: null, decimals: 2 }, set)).toHaveProperty("error");
  });
  it("allocates oldest first and never beyond an item's open amount", () => {
    expect(allocateOldestFirst(150, [{ id: "a", open: 100 }, { id: "b", open: 80 }, { id: "c", open: 10 }], 2)).toEqual([{ item_id: "a", amount: 100 }, { item_id: "b", amount: 50 }]);
    expect(allocateOldestFirst(20, [{ id: "a", open: -5 }, { id: "b", open: 30 }], 2)).toEqual([{ item_id: "b", amount: 20 }]);
  });
});

describe("invoices in a Finance workspace (F2)", () => {
  it("keeps line VAT on with e-invoicing, or with Finance and a VAT scheme", () => {
    expect(lineVatEnabled({ finance: true } as never, {} as never, true)).toBe(true);
    expect(lineVatEnabled({ finance: true } as never, {} as never, false)).toBe(false);
    expect(lineVatEnabled({} as never, {} as never, true)).toBe(false);
  });
  it("recognises a freeze-trigger refusal and words it", () => {
    const e = { code: "42501", message: "FN006: This invoice is posted. Cancel it or raise a credit note." };
    expect(isFinanceRefusal(e)).toBe(true);
    expect(isFinanceRefusal({ code: "42501", message: "permission denied" })).toBe(false);
    expect(financeRefusalText(e)).toBe("This invoice is posted. Cancel it or raise a credit note.");
  });
  it("maps every invoice write route's refusal to 409", () => {
    for (const f of ["src/app/api/invoices/[id]/route.ts", "src/app/api/invoices/[id]/lines/route.ts", "src/app/api/invoices/[id]/lines/[lineId]/route.ts"]) {
      expect(readFileSync(join(process.cwd(), f), "utf8"), f).toContain("isFinanceRefusal(error)");
    }
  });
  it("records a payment on an invoice as a receipt when the books are kept here", () => {
    const src = readFileSync(join(process.cwd(), "src/app/api/invoices/[id]/payments/route.ts"), "utf8");
    expect(src).toContain("recordReceipt(");
    expect(src).toContain("fin.on");
  });
});
