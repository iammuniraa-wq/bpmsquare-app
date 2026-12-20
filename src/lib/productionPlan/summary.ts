import { isoWeek, addDays, weekStartOf } from "./rules";
import type { PlanEntry, PlanItem, PlanMould, PlanStatus } from "./types";

// Sums for the board's footer rows, its header and the project tab. Pure.

const r1 = (n: number) => Math.round(n * 10) / 10;
const r2 = (n: number) => Math.round(n * 100) / 100;

export type DayTotals = { day: string; hours: number; capacity: number; pieces: number; concrete: number; steel: number };

export function dayTotals(entries: readonly PlanEntry[], moulds: readonly PlanMould[], days: readonly string[]): DayTotals[] {
  const capacity = r1(moulds.filter((m) => m.active).reduce((s, m) => s + m.capacity_hours, 0));
  return days.map((day) => {
    const on = entries.filter((e) => e.plan_date === day);
    return {
      day, capacity, pieces: on.length,
      hours: r1(on.reduce((s, e) => s + e.hours, 0)),
      concrete: r1(on.reduce((s, e) => s + (e.volume_m3 ?? 0), 0)),
      steel: r2(on.reduce((s, e) => s + (e.steel_t ?? 0), 0)),
    };
  });
}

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

/** Everything one project has: each piece is in exactly one of cast / released / planned / repair / to plan / waiting for its drawing. */
export function projectPlanSummary(entries: readonly PlanEntry[], items: readonly PlanItem[]): ProjectPlanSummary {
  const c = (s: PlanStatus) => entries.filter((e) => e.status === s).length;
  const unplanned = items.reduce((s, i) => s + i.remaining, 0);
  const waiting = items.filter((i) => i.lock).reduce((s, i) => s + i.remaining, 0);
  const byWeek = new Map<string, ProjectPlanSummary["weeks"][number]>();
  for (const e of entries) {
    const ws = weekStartOf(e.plan_date);
    const w = byWeek.get(ws) ?? { weekStart: ws, week: isoWeek(addDays(ws, 1)), cast: 0, released: 0, planned: 0, repair: 0 };
    w[e.status] += 1;
    byWeek.set(ws, w);
  }
  return {
    total: entries.length + unplanned, cast: c("cast"), released: c("released"), planned: c("planned"), repair: c("repair"),
    toPlan: unplanned - waiting, waiting,
    weeks: [...byWeek.values()].sort((a, b) => a.weekStart.localeCompare(b.weekStart)),
  };
}
