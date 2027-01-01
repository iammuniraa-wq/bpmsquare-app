import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fakeDb, type Row } from "@/lib/marketing/testFakeDb";

// Security review 2027-01-01: with the books kept here a payment on an invoice is a ledger receipt, so the legacy route asks for
// the same Receivables access as the Finance receipts route. Without books kept here it behaves exactly as before.

let client: SupabaseClient;
const state = { finOn: true, guard: "ok" as "ok" | "refuse", receipts: 0 };

vi.mock("@/lib/supabase-server", () => ({
  requireTenantUser: async () => ({ supabase: client, tenantId: "t1", userId: "u1", role: "member" }),
  createAdminSupabase: () => client,
  getAuthUser: async () => ({ id: "u1", email: "u@x.test" }),
}));
vi.mock("@/lib/changeLog", () => ({ logChange: async () => {} }));
vi.mock("@/lib/events/emitters", () => ({ emitInvoicePaid: async () => {} }));
vi.mock("@/lib/tenant", () => ({ getTenantCurrency: async () => ({ code: "SAR", symbol: "SAR", locale: "en-SA" }) }));
vi.mock("@/lib/finance/invoiceLink", () => ({
  invoiceFinance: async () => ({ on: state.finOn, vat: false, einvoicing: false, goLive: null, baseCurrency: state.finOn ? "SAR" : null, vatRate: 0 }),
}));
vi.mock("@/lib/finance/post/queue", () => ({ drainQueue: async () => {} }));
vi.mock("@/lib/finance/payments", () => ({ recordReceipt: async () => { state.receipts++; return { ok: true, id: "p1", ref: "RCT-0001" }; } }));
vi.mock("@/lib/finance/server", async () => {
  const { NextResponse } = await import("next/server");
  return {
    financeGuard: async (area: string, object: string) => {
      expect(area).toBe("receivables");
      expect(object).toBe("fin_payments");
      return state.guard === "ok" ? { books: { owner: "bpmsquare" }, pending: false } : NextResponse.json({ error: "No access to Finance" }, { status: 403 });
    },
    booksBlock: () => null,
  };
});

const route = await import("./route");

function seed() {
  const db = fakeDb({
    invoices: [{ id: "i1", tenant_id: "t1", ref: "INV-1", status: "sent", total: 100, paid_amount: 0, account_id: "a1", einvoice_seq: null } as Row],
    invoice_payments: [],
    fin_open_items: [{ id: "oi1", tenant_id: "t1", doc_type: "invoice", doc_id: "i1", status: "open", open_amount: 100, party_id: "a1" } as Row],
  });
  client = db.client as unknown as SupabaseClient;
  return db;
}
const post = () => route.POST(new Request("http://x/api/invoices/i1/payments", { method: "POST", body: JSON.stringify({ amount: 40 }) }) as never, { params: Promise.resolve({ id: "i1" }) });

describe("POST /api/invoices/[id]/payments and Finance access", () => {
  beforeEach(() => { state.finOn = true; state.guard = "ok"; state.receipts = 0; });

  it("books kept here, no Receivables access: refused, nothing recorded", async () => {
    const db = seed();
    state.guard = "refuse";
    const res = await post();
    expect(res.status).toBe(403);
    expect(state.receipts).toBe(0);
    expect(((await db.client.from("invoice_payments").select("*")) as unknown as { data: Row[] }).data).toHaveLength(0);
  });

  it("books kept here, with Receivables access: the payment is a receipt", async () => {
    seed();
    const res = await post();
    expect(res.status).toBe(201);
    expect(state.receipts).toBe(1);
  });

  it("no books kept here: the plain payment as before, no Finance check", async () => {
    const db = seed();
    state.finOn = false;
    state.guard = "refuse";
    const res = await post();
    expect(res.status).toBe(201);
    expect(state.receipts).toBe(0);
    expect(((await db.client.from("invoice_payments").select("*")) as unknown as { data: Row[] }).data).toHaveLength(1);
  });

  it("the invoice page hides the action for someone the route would refuse", () => {
    const page = readFileSync("src/app/(app)/invoices/[id]/page.tsx", "utf8");
    expect(page).toContain('mayUseFinanceArea("receivables", "fin_payments")');
    expect(page).toMatch(/const canRecordPayment = mayReceive &&/);
    expect(page).toContain("allowed={mayReceive}");
    const panel = readFileSync("src/app/(app)/invoices/[id]/RecordPaymentPanel.tsx", "utf8");
    expect(panel).toMatch(/const canRecord = allowed &&/);
  });
});
