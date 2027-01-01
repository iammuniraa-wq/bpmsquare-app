import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { roundTo } from "./money";

// Report reads (design 4, 14.3). Trial balance comes from fin_trial_balance; everything else is built from it or from a
// paged read of lines. Service role with the tenant filter on every query.

export type TbRow = { account_id: string; code: string; name: string; type: string; subtype: string; opening: number; debit: number; credit: number; closing: number };
export type TbFilter = { from: string; to: string; cost_centre_id?: string | null; project_id?: string | null; entity_id?: string | null };

export async function trialBalance(admin: SupabaseClient, tenantId: string, f: TbFilter, decimals: number): Promise<{ rows: TbRow[]; error?: { code?: string; message?: string } }> {
  const [tb, accs] = await Promise.all([
    admin.rpc("fin_trial_balance", { p_tenant: tenantId, p_from: f.from, p_to: f.to, p_cost_centre: f.cost_centre_id ?? null, p_project: f.project_id ?? null, p_entity: f.entity_id ?? null }),
    admin.from("fin_accounts").select("id, code, name, type, subtype").eq("tenant_id", tenantId),
  ]);
  if (tb.error) return { rows: [], error: tb.error };
  const byId = new Map(((accs.data ?? []) as { id: string; code: string; name: string; type: string; subtype: string }[]).map((a) => [a.id, a]));
  const rows = ((tb.data ?? []) as { account_id: string; opening: number; debit: number; credit: number; closing: number }[])
    .map((r) => {
      const a = byId.get(r.account_id);
      return {
        account_id: r.account_id, code: a?.code ?? "?", name: a?.name ?? "?", type: a?.type ?? "asset", subtype: a?.subtype ?? "current_asset",
        opening: roundTo(Number(r.opening), decimals), debit: roundTo(Number(r.debit), decimals), credit: roundTo(Number(r.credit), decimals), closing: roundTo(Number(r.closing), decimals),
      };
    })
    .filter((r) => r.opening !== 0 || r.debit !== 0 || r.credit !== 0 || r.closing !== 0)
    .sort((a, b) => a.code.localeCompare(b.code));
  return { rows };
}

export type GlLine = { id: string; entry_id: string; entry_ref: string; entry_date: string; source_type: string; source_id: string | null; source_ref: string | null; description: string | null; debit: number; credit: number; balance: number };

/** The posted lines of one account in a range, oldest first, with the running balance from the opening. */
export async function glDetail(admin: SupabaseClient, tenantId: string, accountId: string, from: string, to: string, page: number, size = 100, decimals = 2) {
  const [{ data: open }, lines] = await Promise.all([
    admin.rpc("fin_trial_balance", { p_tenant: tenantId, p_from: from, p_to: to, p_cost_centre: null, p_project: null, p_entity: null }),
    admin.from("fin_entry_lines").select("id, entry_id, entry_date, description, debit, credit, line_no", { count: "exact" })
      .eq("tenant_id", tenantId).eq("account_id", accountId).gte("entry_date", from).lte("entry_date", to)
      .order("entry_date").order("created_at").order("line_no").range((page - 1) * size, page * size - 1),
  ]);
  const tbRow = ((open ?? []) as { account_id: string; opening: number }[]).find((r) => r.account_id === accountId);
  let balance = Number(tbRow?.opening ?? 0);
  const raw = (lines.data ?? []) as { id: string; entry_id: string; entry_date: string; description: string | null; debit: number; credit: number }[];
  if (page > 1 && raw.length) {
    const { data: before } = await admin.from("fin_entry_lines").select("debit, credit").eq("tenant_id", tenantId).eq("account_id", accountId)
      .gte("entry_date", from).lte("entry_date", to).order("entry_date").order("created_at").order("line_no").range(0, (page - 1) * size - 1);
    for (const b of (before ?? []) as { debit: number; credit: number }[]) balance += Number(b.debit) - Number(b.credit);
  }
  const entryIds = [...new Set(raw.map((l) => l.entry_id))];
  const { data: entries } = entryIds.length
    ? await admin.from("fin_entries").select("id, ref, source_type, source_id, source_ref, description").eq("tenant_id", tenantId).in("id", entryIds)
    : { data: [] };
  const eById = new Map(((entries ?? []) as { id: string; ref: string; source_type: string; source_id: string | null; source_ref: string | null; description: string | null }[]).map((e) => [e.id, e]));
  const opening = roundTo(balance, decimals);
  const rows: GlLine[] = raw.map((l) => {
    balance += Number(l.debit) - Number(l.credit);
    const e = eById.get(l.entry_id);
    return { id: l.id, entry_id: l.entry_id, entry_ref: e?.ref ?? "", entry_date: l.entry_date, source_type: e?.source_type ?? "", source_id: e?.source_id ?? null, source_ref: e?.source_ref ?? null, description: l.description ?? e?.description ?? null, debit: Number(l.debit), credit: Number(l.credit), balance: roundTo(balance, decimals) };
  });
  return { opening: Number(tbRow?.opening ?? 0), pageOpening: opening, rows, total: lines.count ?? rows.length, error: lines.error };
}

/** First and last day of the month holding `d` (YYYY-MM-DD). */
export function monthRange(d: string): { from: string; to: string } {
  const [y, m] = d.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${y}-${String(m).padStart(2, "0")}-01`, to: `${y}-${String(m).padStart(2, "0")}-${String(last).padStart(2, "0")}` };
}

/** Start of the fiscal year holding `d`. */
export function fyStart(d: string, fyStartMonth: number): string {
  const [y, m] = d.split("-").map(Number);
  const year = m >= fyStartMonth ? y : y - 1;
  return `${year}-${String(fyStartMonth).padStart(2, "0")}-01`;
}
