import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadActorNames } from "@/lib/actorNames";
import { isMissingSchema } from "./server";
import { CALL_LIMITS, newestFirst, type CallKind, type CallView } from "./calls";

// Server side of the logged calls (migration 0225, slice 4; on every deal since 0278). Tenant-scoped on the admin client; a missing
// table answers `pending`. `changes_quote` came with 0278: until that is applied the reads fall back to the older columns.

export const CALL_COLS_BASE = "id, kind, occurred_at, with_whom, summary, outcome, next_step, next_step_due, next_step_done_at, logged_by";
export const CALL_COLS = `${CALL_COLS_BASE}, changes_quote`;
export type CallRow = {
  id: string; kind: CallKind; occurred_at: string; with_whom: string | null; summary: string; outcome: string | null;
  next_step: string | null; next_step_due: string | null; next_step_done_at: string | null; logged_by: string | null; changes_quote?: boolean | null;
};

/** Runs a deal_activities read with the 0278 columns, and once more without them if that migration is not applied yet. */
export async function withCallCols<T>(run: (cols: string) => PromiseLike<{ data: T | null; error: { code?: string; message?: string } | null }>) {
  const first = await run(CALL_COLS);
  if (!(first.error && (first.error.code === "42703" || first.error.code === "PGRST204"))) return first;
  return run(CALL_COLS_BASE);
}

/** Insert or update without `changes_quote` when its column is not there yet (0278 pending): the rest of the entry still saves. */
export async function writeCallTolerant<T extends Record<string, unknown>>(write: (row: T) => PromiseLike<{ data?: unknown; error: { code?: string; message?: string } | null }>, row: T) {
  const first = await write(row);
  if (!(first.error && (first.error.code === "42703" || first.error.code === "PGRST204") && "changes_quote" in row)) return first;
  const { changes_quote: _drop, ...rest } = row;
  void _drop;
  return write(rest as T);
}

export async function listCalls(admin: SupabaseClient, tenantId: string, opportunityId: string, caller: { userId: string; isAdmin: boolean }): Promise<{ calls: CallView[]; pending: boolean }> {
  const { data, error } = await withCallCols<CallRow[]>((cols) => admin.from("deal_activities").select(cols).eq("tenant_id", tenantId).eq("opportunity_id", opportunityId).order("occurred_at", { ascending: false }).limit(CALL_LIMITS.perDeal) as unknown as PromiseLike<{ data: CallRow[] | null; error: { code?: string; message?: string } | null }>);
  if (error) return { calls: [], pending: isMissingSchema(error) };
  const rows = (data ?? []) as CallRow[];
  const names = await loadActorNames(admin, tenantId, rows.map((r) => r.logged_by));
  return {
    pending: false,
    calls: newestFirst(rows.map((r): CallView => ({
      id: r.id, kind: r.kind, occurred_at: r.occurred_at, with_whom: r.with_whom, summary: r.summary, outcome: r.outcome,
      next_step: r.next_step, next_step_due: r.next_step_due, next_step_done_at: r.next_step_done_at, changes_quote: r.changes_quote === true,
      logged_by_name: r.logged_by ? names.get(r.logged_by) ?? null : null,
      can_change: caller.isAdmin || r.logged_by === caller.userId,
    }))),
  };
}

export type DueFollowUp = {
  call_id: string; opportunity_id: string; ref: string | null; title: string; account_name: string | null;
  next_step: string; due: string; logged_by: string | null; owner_id: string | null;
};

/**
 * The open next steps due up to `horizonDays` after the workspace's today (overdue ones included), on open deals, earliest first:
 * the Pipeline board's "Follow-ups due". A missing table (0225 pending) is an empty list.
 */
export async function listDueFollowUps(admin: SupabaseClient, tenantId: string, todayKey: string, horizonDays = 7): Promise<DueFollowUp[]> {
  const until = new Date(Date.parse(`${todayKey}T00:00:00Z`) + horizonDays * 86_400_000).toISOString().slice(0, 10);
  const { data, error } = await admin.from("deal_activities")
    .select("id, opportunity_id, next_step, next_step_due, logged_by, opportunities!inner(ref, title, owner_id, outcome, account_id, accounts(name))")
    .eq("tenant_id", tenantId).eq("opportunities.tenant_id", tenantId).eq("opportunities.outcome", "open")
    .not("next_step", "is", null).is("next_step_done_at", null).lte("next_step_due", until)
    .order("next_step_due", { ascending: true }).limit(200);
  if (error) return [];
  type Row = { id: string; opportunity_id: string; next_step: string; next_step_due: string; logged_by: string | null; opportunities: { ref: string | null; title: string; owner_id: string | null; accounts: { name: string } | { name: string }[] | null } | null };
  return ((data ?? []) as unknown as Row[]).flatMap((r) => {
    if (!r.opportunities) return [];
    const acct = Array.isArray(r.opportunities.accounts) ? r.opportunities.accounts[0] : r.opportunities.accounts;
    return [{ call_id: r.id, opportunity_id: r.opportunity_id, ref: r.opportunities.ref, title: r.opportunities.title, account_name: acct?.name ?? null, next_step: r.next_step, due: r.next_step_due, logged_by: r.logged_by, owner_id: r.opportunities.owner_id }];
  });
}
