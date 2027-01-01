import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { roundTo } from "./money";

// Open items and ageing (design 8.4). Ageing uses fin_ageing, which rebuilds what was open at the as-of date from the
// allocations, so a past date shows the past. Names come from accounts / suppliers of this tenant only.

export type AgeingRow = { party_id: string; name: string; buckets: [number, number, number, number, number]; total: number; overdue: number };
export const BUCKET_LABELS = ["Not due", "1-30", "31-60", "61-90", "Over 90"] as const;

export async function ageing(admin: SupabaseClient, tenantId: string, control: "ar" | "ap", asOf: string, decimals: number): Promise<{ rows: AgeingRow[]; totals: number[]; error?: { code?: string; message?: string } }> {
  const { data, error } = await admin.rpc("fin_ageing", { p_tenant: tenantId, p_control: control, p_as_of: asOf });
  if (error) return { rows: [], totals: [0, 0, 0, 0, 0, 0], error };
  const by = new Map<string, AgeingRow>();
  // Payables are credits (negative open items); the ageing shows what is owed as a positive number either way.
  const sign = control === "ap" ? -1 : 1;
  for (const raw of (data ?? []) as { party_id: string; open_base: number; bucket: number }[]) {
    const r = { ...raw, open_base: sign * Number(raw.open_base) };
    const row = by.get(r.party_id) ?? { party_id: r.party_id, name: "", buckets: [0, 0, 0, 0, 0], total: 0, overdue: 0 };
    const b = Math.min(4, Math.max(0, Number(r.bucket)));
    row.buckets[b] = roundTo(row.buckets[b] + Number(r.open_base), decimals);
    row.total = roundTo(row.total + Number(r.open_base), decimals);
    if (b > 0) row.overdue = roundTo(row.overdue + Number(r.open_base), decimals);
    by.set(r.party_id, row);
  }
  const ids = [...by.keys()];
  if (ids.length > 0) {
    const { data: names } = await admin.from(control === "ar" ? "accounts" : "suppliers").select("id, name").eq("tenant_id", tenantId).in("id", ids);
    for (const n of (names ?? []) as { id: string; name: string }[]) by.get(n.id)!.name = n.name;
  }
  const rows = [...by.values()].filter((r) => r.total !== 0).sort((a, b) => b.total - a.total);
  const totals = [0, 1, 2, 3, 4].map((i) => roundTo(rows.reduce((s, r) => s + r.buckets[i], 0), decimals));
  totals.push(roundTo(rows.reduce((s, r) => s + r.total, 0), decimals));
  return { rows, totals };
}

export type OpenItem = {
  id: string; control: string; party_id: string; doc_type: string; doc_id: string | null; doc_ref: string; doc_date: string; due_date: string;
  currency: string; amount: number; open_amount: number; status: string; entry_id: string;
};

export async function openItemsOf(admin: SupabaseClient, tenantId: string, control: "ar" | "ap", partyId: string, all = false): Promise<OpenItem[]> {
  let q = admin.from("fin_open_items").select("id, control, party_id, doc_type, doc_id, doc_ref, doc_date, due_date, currency, amount, open_amount, status, entry_id")
    .eq("tenant_id", tenantId).eq("control", control).eq("party_id", partyId);
  if (!all) q = q.eq("status", "open");
  const { data } = await q.order("due_date").order("doc_date").limit(500);
  return (data ?? []) as OpenItem[];
}

/** What one customer owes today and how much of it is overdue (account page card). */
export async function customerBalance(admin: SupabaseClient, tenantId: string, partyId: string, today: string, decimals: number): Promise<{ balance: number; overdue: number; items: number }> {
  const items = await openItemsOf(admin, tenantId, "ar", partyId);
  return {
    balance: roundTo(items.reduce((s, i) => s + Number(i.open_amount), 0), decimals),
    overdue: roundTo(items.filter((i) => Number(i.open_amount) > 0 && i.due_date < today).reduce((s, i) => s + Number(i.open_amount), 0), decimals),
    items: items.length,
  };
}
