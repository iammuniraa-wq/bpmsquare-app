import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { logChange } from "@/lib/changeLog";
import { emitInvoicePaid } from "@/lib/events/emitters";
import { parseFnError } from "./errors";
import { decimalsOf, roundTo } from "./money";
import { buildReceipt, buildSupplierPayment } from "./post/build/payment";
import { loadRuleset } from "./post/load/ruleset";
import { isDate, isUuid } from "./server";

// Recording a receipt (design 8.2): one call posts the payment, its ledger entry and its allocations (fin_post_payment).
// Used by Finance > Receivables and, in a finance workspace, by POST /api/invoices/[id]/payments, so the old API keeps its
// shape. Every id from the body is checked against this tenant before it is used; the SQL function checks again.

export const METHODS = ["bank_transfer", "cheque", "cash", "card", "other"] as const;
export type ReceiptBody = {
  party_id: unknown; payment_date?: unknown; bank_account_id?: unknown; amount: unknown; charges?: unknown; method?: unknown;
  reference?: unknown; note?: unknown; allocations?: unknown; source_type?: unknown; source_id?: unknown; custom_data?: unknown;
};
export type ReceiptOk = { ok: true; id: string; ref: string; paidInvoices: string[] };
export type ReceiptFail = { ok: false; status: number; error: string };

const str = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);

export async function recordReceipt(admin: SupabaseClient, tenantId: string, userId: string, email: string | null, baseCurrency: string, body: ReceiptBody): Promise<ReceiptOk | ReceiptFail> {
  const fail = (error: string, status = 422): ReceiptFail => ({ ok: false, status, error });
  const d = decimalsOf(baseCurrency);
  const amount = roundTo(Number(body.amount), d);
  const charges = roundTo(Number(body.charges ?? 0) || 0, d);
  if (!Number.isFinite(amount) || amount <= 0) return fail("The amount must be more than zero");
  if (charges < 0 || charges >= amount) return fail("Bank charges must be less than the amount");
  const date = isDate(body.payment_date) ? body.payment_date : new Date().toISOString().slice(0, 10);
  const method = typeof body.method === "string" && (METHODS as readonly string[]).includes(body.method) ? body.method : null;

  if (!isUuid(body.party_id)) return fail("Choose the customer");
  const { data: party } = await admin.from("accounts").select("id, name").eq("id", body.party_id).eq("tenant_id", tenantId).maybeSingle();
  if (!party) return fail("Customer not found", 404);

  let bankQ = admin.from("fin_bank_accounts").select("id, account_id, currency, active, name").eq("tenant_id", tenantId).eq("active", true);
  bankQ = isUuid(body.bank_account_id) ? bankQ.eq("id", body.bank_account_id) : bankQ.order("is_default", { ascending: false }).limit(1);
  const { data: banks } = await bankQ;
  const bank = ((banks ?? []) as { id: string; account_id: string; currency: string; name: string }[])[0];
  if (!bank) return fail(isUuid(body.bank_account_id) ? "Bank account not found" : "Add a bank account in Settings > Finance first", isUuid(body.bank_account_id) ? 404 : 409);
  if (bank.currency !== baseCurrency) return fail("Receipts in another currency arrive with currencies (later)");

  const raw = Array.isArray(body.allocations) ? body.allocations : [];
  if (raw.length > 200) return fail("Too many allocations in one receipt");
  const allocs: { item_id: string; amount: number }[] = [];
  for (const a of raw) {
    const x = (a ?? {}) as { item_id?: unknown; amount?: unknown };
    const amt = roundTo(Number(x.amount), d);
    if (!isUuid(x.item_id) || !Number.isFinite(amt) || amt <= 0) return fail("Each allocation needs an item and an amount");
    allocs.push({ item_id: x.item_id, amount: amt });
  }
  const itemIds = [...new Set(allocs.map((a) => a.item_id))];
  if (itemIds.length !== allocs.length) return fail("An item is allocated twice");
  let docIds: string[] = [];
  if (itemIds.length > 0) {
    const { data: items } = await admin.from("fin_open_items").select("id, control, party_id, open_amount, status, doc_type, doc_id").eq("tenant_id", tenantId).in("id", itemIds);
    const rows = (items ?? []) as { id: string; control: string; party_id: string; open_amount: number; status: string; doc_type: string; doc_id: string | null }[];
    if (rows.length !== itemIds.length) return fail("An item was not found", 404);
    for (const a of allocs) {
      const it = rows.find((r) => r.id === a.item_id)!;
      if (it.control !== "ar" || it.party_id !== party.id || it.status !== "open" || Number(it.open_amount) <= 0) return fail("An item is not open for this customer");
      if (a.amount > Number(it.open_amount)) return fail("An allocation is more than what is open");
    }
    docIds = rows.filter((r) => (r.doc_type === "invoice" || r.doc_type === "debit_note") && r.doc_id).map((r) => r.doc_id!);
  }
  const allocated = roundTo(allocs.reduce((s, a) => s + a.amount, 0), d);
  if (allocated > amount) return fail("More is allocated than was received");

  const source = typeof body.source_type === "string" && ["invoice", "bank_statement_line", "direct"].includes(body.source_type) ? body.source_type : "direct";
  let sourceId: string | null = null;
  if (source === "invoice" && isUuid(body.source_id)) {
    const { data: si } = await admin.from("invoices").select("id").eq("id", body.source_id).eq("tenant_id", tenantId).maybeSingle();
    if (!si) return fail("Invoice not found", 404);
    sourceId = body.source_id;
  }
  const custom = body.custom_data && typeof body.custom_data === "object" && !Array.isArray(body.custom_data)
    ? Object.fromEntries(Object.entries(body.custom_data as Record<string, unknown>).filter(([k]) => k.startsWith("cf_"))) : {};

  const set = await loadRuleset(admin, tenantId);
  const built = buildReceipt({ partyId: party.id, amount, charges, bankLedgerAccountId: bank.account_id, currency: baseCurrency, description: str(body.reference, 120), decimals: d }, set);
  if ("error" in built) return fail(built.error);

  const { data: id, error } = await admin.rpc("fin_post_payment", {
    p_tenant: tenantId,
    p_payment: {
      direction: "in", party_type: "account", party_id: party.id, payment_date: date, bank_account_id: bank.id, currency: baseCurrency, fx_rate: 1,
      amount, charges, method, reference: str(body.reference, 120), note: str(body.note, 500), source_type: source, source_id: sourceId, custom_data: custom,
    },
    p_entry: { header: { event: "payment.in", description: `Receipt from ${party.name}`.slice(0, 300), via: "app" }, lines: built.lines, items: built.items },
    p_allocs: allocs,
    p_user: userId,
  });
  if (error) {
    const fn = parseFnError(error);
    if (!fn) console.error("[finance] receipt", error.message);
    return fail(fn?.message ?? "Could not record the receipt", fn?.status ?? 500);
  }
  const { data: pay } = await admin.from("fin_payments").select("id, ref").eq("id", id as string).eq("tenant_id", tenantId).maybeSingle();
  const ref = (pay as { ref?: string } | null)?.ref ?? "";
  await logChange(admin, {
    tenantId, objectType: "fin_payments", objectId: id as string, objectLabel: ref, action: "create", actorId: userId, actorEmail: email,
    changes: [{ field: "amount", from: null, to: amount }, { field: "customer", from: null, to: party.name }, ...(allocated > 0 ? [{ field: "allocated", from: null, to: allocated }] : [])],
  });

  const paidInvoices: string[] = [];
  if (docIds.length > 0) {
    const { data: invs } = await admin.from("invoices").select("id, ref, status, total, account_id, contact_id").eq("tenant_id", tenantId).in("id", docIds);
    for (const inv of (invs ?? []) as { id: string; ref: string; status: string; total: number; account_id: string; contact_id: string | null }[]) {
      await logChange(admin, {
        tenantId, objectType: "invoices", objectId: inv.id, objectLabel: inv.ref, action: "update", actorId: userId, actorEmail: email,
        changes: [{ field: "Payment recorded", from: null, to: `${ref} on ${date}` }],
      });
      if (inv.status === "paid") {
        paidInvoices.push(inv.id);
        await emitInvoicePaid(tenantId, { invoiceId: inv.id, ref: inv.ref, total: inv.total, accountId: inv.account_id, contactId: inv.contact_id, actorId: userId });
      }
    }
  }
  return { ok: true, id: id as string, ref, paidInvoices };
}

/** Paying a supplier (design 9.6): the same fin_post_payment, direction out, settling the supplier's posted bills. */
export async function recordSupplierPayment(admin: SupabaseClient, tenantId: string, userId: string, email: string | null, baseCurrency: string, body: ReceiptBody): Promise<ReceiptOk | ReceiptFail> {
  const fail = (error: string, status = 422): ReceiptFail => ({ ok: false, status, error });
  const d = decimalsOf(baseCurrency);
  const amount = roundTo(Number(body.amount), d);
  const charges = roundTo(Number(body.charges ?? 0) || 0, d);
  if (!Number.isFinite(amount) || amount <= 0) return fail("The amount must be more than zero");
  if (charges < 0) return fail("Bank charges cannot be negative");
  const date = isDate(body.payment_date) ? body.payment_date : new Date().toISOString().slice(0, 10);
  const method = typeof body.method === "string" && (METHODS as readonly string[]).includes(body.method) ? body.method : null;
  if (!isUuid(body.party_id)) return fail("Choose the supplier");
  const { data: party } = await admin.from("suppliers").select("id, name").eq("id", body.party_id).eq("tenant_id", tenantId).maybeSingle();
  if (!party) return fail("Supplier not found", 404);

  let bankQ = admin.from("fin_bank_accounts").select("id, account_id, currency, active, name").eq("tenant_id", tenantId).eq("active", true);
  bankQ = isUuid(body.bank_account_id) ? bankQ.eq("id", body.bank_account_id) : bankQ.order("is_default", { ascending: false }).limit(1);
  const { data: banks } = await bankQ;
  const bank = ((banks ?? []) as { id: string; account_id: string; currency: string; name: string }[])[0];
  if (!bank) return fail(isUuid(body.bank_account_id) ? "Bank account not found" : "Add a bank account in Settings > Finance first", isUuid(body.bank_account_id) ? 404 : 409);
  if (bank.currency !== baseCurrency) return fail("Payments in another currency arrive with currencies (later)");

  const raw = Array.isArray(body.allocations) ? body.allocations : [];
  if (raw.length > 200) return fail("Too many allocations in one payment");
  const allocs: { item_id: string; amount: number }[] = [];
  for (const a of raw) {
    const x = (a ?? {}) as { item_id?: unknown; amount?: unknown };
    const amt = roundTo(Number(x.amount), d);
    if (!isUuid(x.item_id) || !Number.isFinite(amt) || amt <= 0) return fail("Each allocation needs an item and an amount");
    allocs.push({ item_id: x.item_id, amount: amt });
  }
  const itemIds = [...new Set(allocs.map((a) => a.item_id))];
  if (itemIds.length !== allocs.length) return fail("An item is allocated twice");
  if (itemIds.length > 0) {
    const { data: items } = await admin.from("fin_open_items").select("id, control, party_id, open_amount, status").eq("tenant_id", tenantId).in("id", itemIds);
    const rows = (items ?? []) as { id: string; control: string; party_id: string; open_amount: number; status: string }[];
    if (rows.length !== itemIds.length) return fail("An item was not found", 404);
    for (const a of allocs) {
      const it = rows.find((r) => r.id === a.item_id)!;
      if (it.control !== "ap" || it.party_id !== party.id || it.status !== "open" || Number(it.open_amount) >= 0) return fail("An item is not open for this supplier");
      if (a.amount > Math.abs(Number(it.open_amount))) return fail("An allocation is more than what is open");
    }
  }
  const allocated = roundTo(allocs.reduce((s, a) => s + a.amount, 0), d);
  if (allocated > amount) return fail("More is allocated than is paid");

  let sourceId: string | null = null;
  const source = body.source_type === "supplier_bill" && isUuid(body.source_id) ? "supplier_bill" : "direct";
  if (source === "supplier_bill") {
    const { data: sb } = await admin.from("supplier_bills").select("id").eq("id", body.source_id as string).eq("tenant_id", tenantId).maybeSingle();
    if (!sb) return fail("Bill not found", 404);
    sourceId = body.source_id as string;
  }
  const custom = body.custom_data && typeof body.custom_data === "object" && !Array.isArray(body.custom_data)
    ? Object.fromEntries(Object.entries(body.custom_data as Record<string, unknown>).filter(([k]) => k.startsWith("cf_"))) : {};

  const set = await loadRuleset(admin, tenantId);
  const built = buildSupplierPayment({ partyId: party.id, amount, charges, bankLedgerAccountId: bank.account_id, currency: baseCurrency, description: str(body.reference, 120), decimals: d }, set);
  if ("error" in built) return fail(built.error);
  const { data: id, error } = await admin.rpc("fin_post_payment", {
    p_tenant: tenantId,
    p_payment: {
      direction: "out", party_type: "supplier", party_id: party.id, payment_date: date, bank_account_id: bank.id, currency: baseCurrency, fx_rate: 1,
      amount, charges, method, reference: str(body.reference, 120), note: str(body.note, 500), source_type: source, source_id: sourceId, custom_data: custom,
    },
    p_entry: { header: { event: "payment.out", description: `Payment to ${party.name}`.slice(0, 300), via: "app" }, lines: built.lines, items: built.items },
    p_allocs: allocs,
    p_user: userId,
  });
  if (error) {
    const fn = parseFnError(error);
    if (!fn) console.error("[finance] payment", error.message);
    return fail(fn?.message ?? "Could not record the payment", fn?.status ?? 500);
  }
  const { data: pay } = await admin.from("fin_payments").select("id, ref").eq("id", id as string).eq("tenant_id", tenantId).maybeSingle();
  const ref = (pay as { ref?: string } | null)?.ref ?? "";
  await logChange(admin, {
    tenantId, objectType: "fin_payments", objectId: id as string, objectLabel: ref, action: "create", actorId: userId, actorEmail: email,
    changes: [{ field: "amount", from: null, to: amount }, { field: "supplier", from: null, to: party.name }, ...(allocated > 0 ? [{ field: "allocated", from: null, to: allocated }] : [])],
  });
  return { ok: true, id: id as string, ref, paidInvoices: [] };
}
