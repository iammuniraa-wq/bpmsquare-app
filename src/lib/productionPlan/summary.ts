import { isoWeek, addDays, weekStartOf } from "./rules";
import type { PlanEntry, PlanItem, PlanStatus } from "./types";

// Sums for the board's header figures and the project tab. Pure.

export type BoardCounts = { planned: number; released: number; cast: number; repair: number; toPlan: number; waiting: number };

/** The header figures: pieces of the shown week by state, and what is left to plan across the items. */
export function boardCounts(entriesInView: readonly PlanEntry[], items: readonly PlanItem[]): BoardCounts {
  const n = (s: PlanStatus) => entriesInView.filter((e) => e.status === s).length;
  return {
    planned: n("planned"), released: n("released"), cast: n("cast"), repair: n("repair"),
    toPlan: items.filter((i) => !i.lock).reduce((s, i) => s + i.remaining, 0),
    waiting: items.filter((i) => i.lock).reduce((s, i) => s + i.remaining, 0),
  };
}

export type ProjectPlanSummary = {
  total: number; cast: number; released: number; planned: number; repair: number; toPlan: number; waiting: number;
  weeks: { weekStart: string; week: number; cast: number; released: number; planned: number; repair: number }[];
};

/** Everything one project has (weeks begin on `firstWeekday`, the workspace's working week): each piece is in exactly one of cast / released / planned / repair / to plan / waiting for its drawing. */
export function projectPlanSummary(entries: readonly PlanEntry[], items: readonly PlanItem[], firstWeekday = 0): ProjectPlanSummary {
  const c = (s: PlanStatus) => entries.filter((e) => e.status === s).length;
  const unplanned = items.reduce((s, i) => s + i.remaining, 0);
  const waiting = items.filter((i) => i.lock).reduce((s, i) => s + i.remaining, 0);
  const byWeek = new Map<string, ProjectPlanSummary["weeks"][number]>();
  for (const e of entries) {
    const ws = weekStartOf(e.plan_date, firstWeekday);
    const w = byWeek.get(ws) ?? { weekStart: ws, week: isoWeek(addDays(ws, 3)), cast: 0, released: 0, planned: 0, repair: 0 };
    w[e.status] += 1;
    byWeek.set(ws, w);
  }
  return {
    total: entries.length + unplanned, cast: c("cast"), released: c("released"), planned: c("planned"), repair: c("repair"),
    toPlan: unplanned - waiting, waiting,
    weeks: [...byWeek.values()].sort((a, b) => a.weekStart.localeCompare(b.weekStart)),
  };
}
