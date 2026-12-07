// D365 insights, aggregation (pure, client-safe): turns the read-back rows into the figures of the blocks. No I/O, so the numbers are tested without a database.

import { isLate, sortStatuses, statusIn, statusLabel } from "./pure";

export type OrderLite = { id?: string; project_id: string | null; project_ref?: string | null; status: string | null; due_date: string | null };
export type RequirementLite = { id?: string; project_id: string | null };

export type ProjectCounts = { open: number; late: number; ended: number; requirements: number };

/** Per contract project: open, late and finished orders and the requirement count. Rows with no project are left out (they have no project to show). */
export function projectCounts(orders: readonly OrderLite[], reqs: readonly RequirementLite[], finished: readonly string[], today: string): Map<string, ProjectCounts> {
  const out = new Map<string, ProjectCounts>();
  const of = (id: string) => { let c = out.get(id); if (!c) { c = { open: 0, late: 0, ended: 0, requirements: 0 }; out.set(id, c); } return c; };
  for (const o of orders) {
    if (!o.project_id) continue;
    const c = of(o.project_id);
    if (statusIn(o.status, finished)) c.ended++; else c.open++;
    if (isLate(o, finished, today)) c.late++;
  }
  for (const r of reqs) if (r.project_id) of(r.project_id).requirements++;
  return out;
}

export type StatusBar = { status: string; label: string; count: number; finished: boolean };
export function statusBreakdown(orders: readonly OrderLite[], finished: readonly string[]): StatusBar[] {
  const n = new Map<string, number>();
  for (const o of orders) { const s = o.status?.trim() || "No status"; n.set(s, (n.get(s) ?? 0) + 1); }
  return sortStatuses([...n.keys()]).map((status) => ({ status, label: statusLabel(status), count: n.get(status)!, finished: statusIn(status, finished) }));
}

// Requirements against orders ---------------------------------------------------------------------------------------------------------------

export type OrderItemLite = OrderLite & { item_ref: string | null };
export type RequirementItemLite = RequirementLite & { item_ref: string | null };

export type ProgressRow = { id: string; requested: number; withOrder: number; ended: number };

/**
 * Per project: requirements asked for, how many have a production order of the same item, and how many of those have no order still open and at
 * least one finished. Exact only when one order covers one item; a split or re-run is counted by its item, never twice (design question 2).
 */
export function requirementProgress(orders: readonly OrderItemLite[], reqs: readonly RequirementItemLite[], finished: readonly string[]): ProgressRow[] {
  const items = new Map<string, { open: number; ended: number }>();
  for (const o of orders) {
    if (!o.project_id || !o.item_ref) continue;
    const key = `${o.project_id}|${o.item_ref}`;
    const e = items.get(key) ?? { open: 0, ended: 0 };
    if (statusIn(o.status, finished)) e.ended++; else e.open++;
    items.set(key, e);
  }
  const out = new Map<string, ProgressRow>();
  for (const r of reqs) {
    if (!r.project_id) continue;
    const row = out.get(r.project_id) ?? { id: r.project_id, requested: 0, withOrder: 0, ended: 0 };
    row.requested++;
    const e = r.item_ref ? items.get(`${r.project_id}|${r.item_ref}`) : undefined;
    if (e) { row.withOrder++; if (e.ended > 0 && e.open === 0) row.ended++; }
    out.set(r.project_id, row);
  }
  return [...out.values()].sort((a, b) => b.requested - a.requested);
}

// The state of the read ---------------------------------------------------------------------------------------------------------------------

export type StateRow = { linked: boolean; last_ok_at: string | null; last_status: "ok" | "failed" | null; row_count: number; updated_at?: string | null };
export type OverallState = "live" | "stale" | "not_connected" | "nothing_posted" | "failed";
const DAY = 86_400_000;
/** Freshness: a nightly read is stale after two days. */
export const FRESH_DAYS = 2;

/** One state for the whole read: Not connected until a good read exists; then failed (the latest run failed), stale, nothing posted or live. */
export function overallState(rows: readonly StateRow[], now: Date, freshnessDays = FRESH_DAYS): { state: OverallState; asOf: string | null } {
  const linked = rows.filter((r) => r.linked);
  const good = linked.filter((r) => r.last_ok_at);
  if (!good.length) return { state: "not_connected", asOf: null };
  const asOf = good.map((r) => r.last_ok_at!).sort().at(-1)!;
  const newest = [...linked].sort((a, b) => String(b.updated_at ?? "").localeCompare(String(a.updated_at ?? "")))[0];
  if (newest?.last_status === "failed") return { state: "failed", asOf };
  if (good.reduce((t, r) => t + r.row_count, 0) === 0) return { state: "nothing_posted", asOf };
  const age = now.getTime() - new Date(asOf).getTime();
  return { state: Number.isFinite(age) && age > freshnessDays * DAY ? "stale" : "live", asOf };
}
