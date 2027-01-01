import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ACCOUNT_ROLES } from "./roles";
import { DEFAULT_RULES } from "./post/defaultRules";
import type { PostingRule } from "./post/rules";
import { buildStock, normalSign } from "./post/build/stock";
import { buildBill, receivedCosts } from "./post/build/bill";
import { buildInvoice, type InvoiceSnapshot } from "./post/build/invoice";
import { readBillingChoice } from "./projectBilling";

const roles = Object.fromEntries(ACCOUNT_ROLES.map((r) => [r, `acc-${r}`]));
const rules: PostingRule[] = DEFAULT_RULES.map((r, i) => ({ id: `r${i}`, event: r.event, amount_key: r.amount_key, side: r.side, role: r.role, account_id: null, match: r.match ?? {}, seq: r.seq ?? 0, active: true }));
const set = { rules, roles };
const sum = (lines: { debit: number; credit: number }[], k: "debit" | "credit") => Math.round(lines.reduce((s, l) => s + l[k], 0) * 100) / 100;
const on = (lines: { account_id: string; debit: number; credit: number }[], role: string) => lines.find((l) => l.account_id === `acc-${role}`);
const doc = { id: "d1", ref: "MAT-000001", posting_date: "2027-02-01" };
const opts = { decimals: 2, goLive: "2027-01-01", projectId: null };
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("stock to the ledger (F5)", () => {
  it("acceptance 1a: a goods receipt of 10 x 50 debits inventory and credits GRNI", () => {
    const b = buildStock(doc, [{ movement_type: "RCV_PO", value: 500 }], set, opts);
    if (!("lines" in b)) throw new Error(JSON.stringify(b));
    expect(on(b.lines, "inventory")?.debit).toBe(500);
    expect(on(b.lines, "grni")?.credit).toBe(500);
  });
  it("acceptance 2: a goods issue of 4 at 50 posts cost of sales; its reversal posts the mirror", () => {
    const b = buildStock(doc, [{ movement_type: "ISS_DLV", value: -200 }], set, opts);
    if (!("lines" in b)) throw new Error(JSON.stringify(b));
    expect(on(b.lines, "cogs")?.debit).toBe(200);
    expect(on(b.lines, "inventory")?.credit).toBe(200);
    const r = buildStock(doc, [{ movement_type: "ISS_DLV", value: 200, is_reversal: true }], set, opts);
    if (!("lines" in r)) throw new Error(JSON.stringify(r));
    expect(on(r.lines, "cogs")?.credit).toBe(200);
    expect(on(r.lines, "inventory")?.debit).toBe(200);
  });
  it("acceptance 3: count loss, scrap, project and work order issues go to their roles; the project rides on its line", () => {
    const b = buildStock(doc, [
      { movement_type: "CNT_LOSS", value: -10 }, { movement_type: "SCRAP", value: -20 },
      { movement_type: "ISS_PRJ", value: -30 }, { movement_type: "ISS_WO", value: -40 },
    ], set, { ...opts, projectId: "prj-1" });
    if (!("lines" in b)) throw new Error(JSON.stringify(b));
    expect(on(b.lines, "stock_adjustment")?.debit).toBe(10);
    expect(on(b.lines, "scrap_loss")?.debit).toBe(20);
    expect(on(b.lines, "project_cost")).toMatchObject({ debit: 30, project_id: "prj-1" });
    expect(on(b.lines, "service_cost")?.debit).toBe(40);
    expect(on(b.lines, "inventory")?.credit).toBe(100);
    expect(sum(b.lines, "debit")).toBe(sum(b.lines, "credit"));
  });
  it("acceptance 4: a transfer carries no value and is skipped; a document from before go-live too", () => {
    expect(buildStock(doc, [{ movement_type: "TRF_OUT", value: 0 }, { movement_type: "TRF_IN", value: 0 }], set, opts)).toEqual({ skip: "Nothing of value moved" });
    expect("skip" in buildStock({ ...doc, posting_date: "2026-12-31" }, [{ movement_type: "RCV_PO", value: 5 }], set, opts)).toBe(true);
  });
  it("acceptance 5: inventory equals the stock value after a mixed sequence", () => {
    const seq = [
      { movement_type: "OPEN", value: 1000 }, { movement_type: "RCV_PO", value: 500 }, { movement_type: "ISS_DLV", value: -200 },
      { movement_type: "RET_CUST", value: 50 }, { movement_type: "RET_SUPP", value: -100 }, { movement_type: "CNT_GAIN", value: 5 },
      { movement_type: "CNT_LOSS", value: -15 }, { movement_type: "SCRAP", value: -40 }, { movement_type: "ISS_WO", value: -60 },
      { movement_type: "RCV_OTHER", value: 30 }, { movement_type: "ISS_DLV", value: 200, is_reversal: true },
    ];
    let inventory = 0;
    for (const m of seq) {
      const b = buildStock(doc, [m], set, opts);
      if (!("lines" in b)) throw new Error(JSON.stringify(b));
      expect(sum(b.lines, "debit")).toBe(sum(b.lines, "credit"));
      const l = on(b.lines, "inventory");
      inventory += (l?.debit ?? 0) - (l?.credit ?? 0);
    }
    expect(Math.round(inventory * 100) / 100).toBe(seq.reduce((s, m) => s + m.value, 0));
  });
  it("acceptance 6: an unknown movement type is an error, not a silent skip", () => {
    expect(normalSign("NEW_TYPE")).toBe(0);
    expect(buildStock(doc, [{ movement_type: "NEW_TYPE", value: 5 }], set, opts)).toEqual({ error: "No posting rule for the movement type NEW_TYPE" });
  });
});

describe("bills clear goods received not invoiced (F5)", () => {
  it("acceptance 1b: a bill of 10 x 52 against a receipt of 10 x 50 clears 500 from GRNI and posts 20 variance", () => {
    const rc = receivedCosts([{ purchase_order_line_id: "pl", qty: 10 }], "bill", new Map([["pl", { qty: 10, value: 500 }]]), new Map(), 2);
    expect(rc).toEqual([500]);
    const out = buildBill({ id: "b", ref: "BILL-1", kind: "bill", supplier_id: "s", bill_date: "2027-02-05", due_date: null, vat_treatment: "domestic", entity_id: null },
      [{ amount: 520, vat_category: "S", vat_rate: 15, expense_account_id: null, cost_centre_id: null, project_id: null, description: "Cement", received_cost: rc[0] }],
      set, { vatOn: true, currency: "SAR", decimals: 2, dueDays: 30 });
    if ("error" in out) throw new Error(out.error);
    expect(on(out.lines, "grni")?.debit).toBe(500);
    expect(on(out.lines, "price_variance")?.debit).toBe(20);
    expect(on(out.lines, "ap")?.credit).toBe(598);
    expect(on(out.lines, "purchase_expense")).toBeUndefined();
  });
  it("splits a receipt across bills and lets the last one take what is left", () => {
    const rec = new Map([["pl", { qty: 3, value: 100 }]]);
    const first = receivedCosts([{ purchase_order_line_id: "pl", qty: 1 }], "bill", rec, new Map(), 2);
    expect(first).toEqual([33.33]);
    const second = receivedCosts([{ purchase_order_line_id: "pl", qty: 2 }], "bill", rec, new Map([["pl", { qty: 1, value: 33.33 }]]), 2);
    expect(second).toEqual([66.67]);
  });
  it("clears nothing without a posted receipt, for a line with no order, or for a credit", () => {
    expect(receivedCosts([{ purchase_order_line_id: "pl", qty: 1 }, { purchase_order_line_id: null, qty: 1 }], "bill", new Map(), new Map(), 2)).toEqual([null, null]);
    expect(receivedCosts([{ purchase_order_line_id: "pl", qty: 1 }], "credit", new Map([["pl", { qty: 1, value: 5 }]]), new Map(), 2)).toEqual([null]);
  });
});

const snap = (over: Partial<InvoiceSnapshot["invoice"]>, amount: number, vat = true): InvoiceSnapshot => ({
  invoice: {
    id: "inv", ref: "INV-1", account_id: "acct", entity_id: null, status: "sent", total: amount, discount_type: "pct", discount_pct: 0, discount_fixed: 0,
    issued_at: "2027-02-01T10:00:00Z", created_at: "2027-02-01T09:00:00Z", due_date: null, ...over,
  },
  lines: [{ amount, vat_category: vat ? "S" : "O", vat_rate: vat ? 15 : 0, description: "Milestone" }], vat, books: { go_live_date: "2027-01-01", base_currency: "SAR" }, decimals: 2, actorId: null,
});

describe("contract billing (F5)", () => {
  it("acceptance 7a: an advance invoice credits advances from customers", () => {
    const b = buildInvoice(snap({ billing_kind: "advance" }, 30000), set);
    if (!("lines" in b)) throw new Error(JSON.stringify(b));
    expect(b.event).toBe("invoice.issue.advance");
    expect(on(b.lines, "customer_advances")?.credit).toBe(30000);
    expect(on(b.lines, "vat_output")?.credit).toBe(4500);
  });
  it("acceptance 7b: a progress invoice with 10% retention and 30,000 advance recovered", () => {
    const b = buildInvoice(snap({ billing_kind: "progress", retention_held: 10000, advance_recovered: 30000 }, 100000), set);
    if (!("lines" in b)) throw new Error(JSON.stringify(b));
    expect(b.event).toBe("invoice.issue.progress");
    expect(on(b.lines, "ar")?.debit).toBe(100000 - 30000 + 15000 - 10000);
    expect(on(b.lines, "retention_receivable")?.debit).toBe(10000);
    expect(on(b.lines, "customer_advances")?.debit).toBe(30000);
    expect(on(b.lines, "revenue")?.credit).toBe(100000);
    expect(b.items[0].amount).toBe(75000);
    expect(sum(b.lines, "debit")).toBe(sum(b.lines, "credit"));
  });
  it("acceptance 7c: a retention release moves retention to the receivable with no VAT and no revenue", () => {
    const b = buildInvoice(snap({ billing_kind: "retention_release" }, 10000, false), set);
    if (!("lines" in b)) throw new Error(JSON.stringify(b));
    expect(b.event).toBe("invoice.issue.retention");
    expect(on(b.lines, "ar")?.debit).toBe(10000);
    expect(on(b.lines, "retention_receivable")?.credit).toBe(10000);
    expect(on(b.lines, "revenue")).toBeUndefined();
    expect(b.tax).toEqual([]);
    expect(buildInvoice(snap({ billing_kind: "retention_release" }, 10000, true), set)).toEqual({ error: "A retention release carries no VAT: set its lines to out of scope" });
  });
  it("a standard invoice and a credit note post as before, whatever billing kind they carry", () => {
    const b = buildInvoice(snap({}, 1000), set);
    if (!("lines" in b)) throw new Error(JSON.stringify(b));
    expect(b.event).toBe("invoice.issue");
    const cn = buildInvoice(snap({ einvoice_doc_type: "credit_note", billing_kind: "progress", retention_held: 100 }, 1000), set);
    if (!("lines" in cn)) throw new Error(JSON.stringify(cn));
    expect(cn.event).toBe("credit_note.issue");
    expect(on(cn.lines, "ar")?.credit).toBe(1150);
  });
  it("reads the billing choice of Create invoice and refuses what e-invoicing cannot carry yet", () => {
    expect(readBillingChoice({ billing_kind: "progress", retention_pct: 10 }, 1000, false)).toEqual({ ok: true, choice: { billing_kind: "progress", retention_pct: 10, advance_recovered: 0 } });
    expect(readBillingChoice({ billing_kind: "advance", retention_pct: 10 }, 1000, false).ok).toBe(false);
    expect(readBillingChoice({ billing_kind: "progress", advance_recovered: 100 }, 1000, true).ok).toBe(false);
    expect(readBillingChoice({ billing_kind: "retention_release" }, 1000, true).ok).toBe(false);
    expect(readBillingChoice({ billing_kind: "progress", retention_pct: 50, advance_recovered: 600 }, 1000, false).ok).toBe(false);
    expect(readBillingChoice({ billing_kind: "other" }, 1000, false).ok).toBe(false);
  });
});

describe("stock and projects wiring (F5)", () => {
  it("changes no Logistics file: Finance reads stock, never writes it", () => {
    for (const f of ["src/lib/finance/post/dispatch.ts", "src/lib/finance/grni.ts"]) {
      const src = read(f);
      expect(src).not.toMatch(/from\("stock_(documents|movements|journals|valuation)"\)\.(insert|update|delete|upsert)/);
      expect(src).not.toMatch(/from "@\/lib\/logistics/);
    }
  });
  it("queues stock documents only where the Logistics table exists and the books are kept here", () => {
    const sql = read("supabase/migrations/0323_finance_stock_projects.sql");
    expect(sql).toMatch(/if to_regclass\('public\.stock_documents'\) is not null then/);
    expect(sql).toMatch(/if not fin_books_here\(new\.tenant_id\) then return new; end if;/);
    expect(sql).toMatch(/grant execute on function fin_takeon_stock\(uuid, jsonb, numeric, uuid\) to service_role;/);
  });
  it("a bill posts the receipts waiting in the queue first, so their GRNI is there to clear", () => {
    expect(read("src/lib/finance/bills.ts")).toMatch(/await drainQuietly\(admin, tenantId\);[\s\S]*receivedOnGrni/);
  });
});
