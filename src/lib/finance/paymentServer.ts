import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

// One receipt or payment with its customer, bank account, entry and allocations (record page and GET route). Tenant-scoped.

export type PaymentAllocation = {
  id: string; debit_item_id: string; credit_item_id: string; amount: number; alloc_date: string; status: string;
  other: { id: string; doc_type: string; doc_id: string | null; doc_ref: string; doc_date: string } | null;
};
export type LoadedPayment = {
  payment: Record<string, unknown> & { id: string; ref: string; direction: string; party_type: string; party_id: string; payment_date: string; amount: number; charges: number; method: string | null; reference: string | null; note: string | null; status: string; currency: string; custom_data: Record<string, unknown> | null; source_type: string | null; source_id: string | null };
  party: { id: string; name: string } | null;
  bank: { id: string; name: string; kind: string } | null;
  entry: { id: string; ref: string; reversed_by_id: string | null } | null;
  allocations: PaymentAllocation[];
  on_account: number;
};

export async function loadPayment(admin: SupabaseClient, tenantId: string, id: string): Promise<{ data: LoadedPayment | null; error?: { code?: string; message?: string } }> {
  const { data: p, error } = await admin.from("fin_payments").select("*").eq("tenant_id", tenantId).eq("id", id).maybeSingle();
  if (error) return { data: null, error };
  if (!p) return { data: null };
  const pay = p as { party_type: string; party_id: string; bank_account_id: string; open_item_id: string | null; entry_id: string | null };
  const [{ data: party }, { data: bank }, { data: entry }, allocations, { data: item }] = await Promise.all([
    admin.from(pay.party_type === "supplier" ? "suppliers" : "accounts").select("id, name").eq("tenant_id", tenantId).eq("id", pay.party_id).maybeSingle(),
    admin.from("fin_bank_accounts").select("id, name, kind").eq("tenant_id", tenantId).eq("id", pay.bank_account_id).maybeSingle(),
    pay.entry_id ? admin.from("fin_entries").select("id, ref, reversed_by_id").eq("tenant_id", tenantId).eq("id", pay.entry_id).maybeSingle() : Promise.resolve({ data: null }),
    allocationsOf(admin, tenantId, pay.open_item_id),
    pay.open_item_id ? admin.from("fin_open_items").select("open_amount").eq("tenant_id", tenantId).eq("id", pay.open_item_id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  return {
    data: {
      payment: p as LoadedPayment["payment"], party: party as LoadedPayment["party"], bank: bank as LoadedPayment["bank"], entry: entry as LoadedPayment["entry"], allocations,
      on_account: item ? Math.abs(Number((item as { open_amount: number }).open_amount)) : 0,
    },
  };
}

async function allocationsOf(admin: SupabaseClient, tenantId: string, itemId: string | null): Promise<PaymentAllocation[]> {
  if (!itemId) return [];
  const { data } = await admin.from("fin_allocations").select("id, debit_item_id, credit_item_id, amount, alloc_date, status").eq("tenant_id", tenantId)
    .or(`debit_item_id.eq.${itemId},credit_item_id.eq.${itemId}`).order("created_at");
  const rows = (data ?? []) as Omit<PaymentAllocation, "other">[];
  const others = rows.map((r) => (r.debit_item_id === itemId ? r.credit_item_id : r.debit_item_id));
  const { data: items } = others.length ? await admin.from("fin_open_items").select("id, doc_type, doc_id, doc_ref, doc_date").eq("tenant_id", tenantId).in("id", others) : { data: [] };
  const by = new Map(((items ?? []) as NonNullable<PaymentAllocation["other"]>[]).map((i) => [i.id, i]));
  return rows.map((r) => ({ ...r, other: by.get(r.debit_item_id === itemId ? r.credit_item_id : r.debit_item_id) ?? null }));
}
