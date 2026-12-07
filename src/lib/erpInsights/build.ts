// D365 insights: the figures of the dashboard blocks, made from rows already read (pure: no I/O, no clock of its own).

import { projectCounts, requirementProgress, statusBreakdown, overallState, type StateRow } from "./aggregate";
import { isLate } from "./pure";
import type { EiData, EiLateRow, EiProjectDetail } from "./types";

export type BuildOrder = { project_id: string | null; order_ref: string; item_ref: string | null; status: string | null; due_date: string | null };
export type BuildRequirement = { project_id: string | null; item_ref: string | null; requested_date?: string | null; customer_name?: string | null };
export type BuildProject = { id: string; ref: string | null; name: string; erp_id: string | null; customer: string | null };

export type BuildInput = {
  orders: readonly BuildOrder[];
  reqs: readonly BuildRequirement[];
  projects: readonly BuildProject[];
  states: readonly StateRow[];
  finished: readonly string[];
  now: Date;
  sample: boolean;
  isAdmin: boolean;
  truncated: boolean;
  /** Open orders per project about a week ago (project_kpi_snapshots), for the trend arrow. */
  previousOpen?: ReadonlyMap<string, number | null>;
};

const DAY = 86_400_000;
const labelOf = (p: BuildProject | undefined, fallback: string): string => (p ? `${p.ref ? `${p.ref} ` : ""}${p.name}` : fallback);

/** Monday of the week of `d` (UTC), as YYYY-MM-DD. */
export function weekStart(d: Date): string {
  const day = (d.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day)).toISOString().slice(0, 10);
}

export function buildEiData(i: BuildInput): EiData {
  const today = i.now.toISOString().slice(0, 10);
  const byId = new Map(i.projects.map((p) => [p.id, p]));
  const { state, asOf } = overallState(i.states, i.now);

  const lateOrders = i.orders.filter((o) => isLate(o, i.finished, today)).sort((a, b) => String(a.due_date).localeCompare(String(b.due_date)));
  const lateRowOf = (o: BuildOrder): EiLateRow => ({
    orderRef: o.order_ref, projectId: o.project_id, projectLabel: labelOf(o.project_id ? byId.get(o.project_id) : undefined, "No project"), item: o.item_ref,
    due: o.due_date!, daysLate: Math.max(1, Math.round((Date.parse(today) - Date.parse(o.due_date!)) / DAY)), status: o.status,
  });
  const lateRows: EiLateRow[] = lateOrders.slice(0, 5).map(lateRowOf);

  const counts = projectCounts(i.orders, i.reqs, i.finished, today);
  const progress = requirementProgress(i.orders.map((o) => ({ ...o })), i.reqs, i.finished).map((r) => ({ ...r, label: labelOf(byId.get(r.id), "Project") }));
  const byProject = [...counts.entries()].filter(([, c]) => c.open > 0).sort((a, b) => b[1].open - a[1].open || b[1].late - a[1].late)
    .map(([id, c]) => ({ id, label: labelOf(byId.get(id), "Project"), open: c.open, late: c.late, ended: c.ended }));

  const start = weekStart(i.now);
  const weeks = Array.from({ length: 8 }, (_, n) => ({ start: new Date(Date.parse(start) + n * 7 * DAY).toISOString().slice(0, 10), requirements: 0, orders: 0 }));
  const slot = (date: string | null | undefined) => {
    if (!date || date < start) return -1;
    const n = Math.floor((Date.parse(date) - Date.parse(start)) / (7 * DAY));
    return n >= 0 && n < 8 ? n : -1;
  };
  for (const r of i.reqs) { const n = slot(r.requested_date); if (n >= 0) weeks[n].requirements++; }
  for (const o of i.orders) { if (i.finished.some((f) => f.toLowerCase() === (o.status ?? "").toLowerCase())) continue; const n = slot(o.due_date); if (n >= 0) weeks[n].orders++; }

  const perProject: Record<string, EiProjectDetail> = {};
  const ordersOf = new Map<string, BuildOrder[]>();
  for (const o of i.orders) if (o.project_id) ordersOf.set(o.project_id, [...(ordersOf.get(o.project_id) ?? []), o]);
  for (const p of i.projects) {
    const mine = ordersOf.get(p.id) ?? [];
    const late = mine.filter((o) => isLate(o, i.finished, today)).sort((a, b) => String(a.due_date).localeCompare(String(b.due_date)));
    const dueWeeks = Array.from({ length: 8 }, () => 0);
    for (const o of mine) { if (i.finished.some((f) => f.toLowerCase() === (o.status ?? "").toLowerCase())) continue; const n = slot(o.due_date); if (n >= 0) dueWeeks[n]++; }
    const c = counts.get(p.id);
    perProject[p.id] = { statuses: statusBreakdown(mine, i.finished), orders: mine.length, open: c?.open ?? 0, ended: c?.ended ?? 0, late: late.length, lateRows: late.slice(0, 5).map(lateRowOf), dueWeeks };
  }

  const snapshot = i.projects.map((p) => {
    const c = counts.get(p.id);
    const orders = c ? c.open + c.ended : 0;
    const prev = i.previousOpen?.get(p.id);
    return {
      id: p.id, ref: p.ref, name: p.name, label: labelOf(p, "Project"), customer: p.customer, contract: p.erp_id, requirements: c?.requirements ?? 0, orders,
      endedShare: orders > 0 && c ? c.ended / orders : null, trend: c && prev != null ? c.open - prev : null,
    };
  }).sort((a, b) => b.orders - a.orders || b.requirements - a.requirements);

  return {
    status: "ok", state, asOf, sample: i.sample, truncated: i.truncated, isAdmin: i.isAdmin,
    statuses: statusBreakdown(i.orders, i.finished), totalOrders: i.orders.length,
    late: { count: lateOrders.length, rows: lateRows },
    progress, byProject, weeks, snapshot, perProject,
  };
}
