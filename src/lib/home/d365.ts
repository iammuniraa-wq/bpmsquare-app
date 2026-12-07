// The D365 reporting home: the shapes its six views draw and the pure rules that make them from rows already read (no I/O, no clock of its own).
// The loader is d365.server.ts. Every figure is a count of the D365 read-back copy; nothing here is live from D365.

import type { StatusBar } from "@/lib/erpInsights/aggregate";
import { buildEiData, type BuildInput } from "@/lib/erpInsights/build";
import { statusIn } from "@/lib/erpInsights/pure";
import type { ConnState, EiLateRow } from "@/lib/erpInsights/types";

export type D365Project = {
  id: string; ref: string | null; erpId: string | null; name: string; customer: string | null;
  /** The label the page shows: the D365 project id first, then the CRM ref, then the name. */
  label: string;
  requirements: number; orders: number; open: number; late: number; ended: number;
  /** Finished share of the project's orders, 0..1; null when it has none. */
  endedShare: number | null;
};
export type D365Progress = { id: string; label: string; requested: number; noOrder: number; inProduction: number; finished: number };
export type D365ByProject = { id: string; label: string; open: number; late: number };
export type D365Week = { start: string; orders: number; requirements: number };
export type D365Kpis = { open: number; late: number; reqOpen: number; finished30: number };
export type D365View = { kpis: D365Kpis; statuses: StatusBar[]; late: { count: number; rows: EiLateRow[] }; weeks: D365Week[] };

export type D365Base = {
  today: string;
  state: ConnState | "off";
  asOf: string | null;
  sample: boolean;
  truncated: boolean;
  /** Projects, most orders first. */
  projects: D365Project[];
  progress: D365Progress[];
  byProject: D365ByProject[];
};
export type D365Page = {
  base: D365Base;
  /** The all-projects view. */
  all: D365View;
  /** Every project's view, so choosing one is instant in the browser. */
  views: Record<string, D365View>;
};
/** The page as it reaches the browser: the cached aggregates plus the request-specific parts. */
export type D365Bundle = D365Page & { initial: string | null; stale: boolean; ask: boolean; canProduction: boolean };

export const viewOf = (b: D365Page, projectId: string | null): D365View => (projectId ? b.views[projectId] : undefined) ?? b.all;

const DAY = 86_400_000;
const STALE_HOURS = 24;

/** Older than a day (or never read): the "Stale" chip. */
export function isStale(asOf: string | null, now: Date): boolean {
  if (!asOf) return true;
  const t = Date.parse(asOf);
  return !Number.isFinite(t) || now.getTime() - t > STALE_HOURS * 3_600_000;
}

type Row = BuildInput["orders"][number];
type Req = BuildInput["reqs"][number];

/** Finished in the last 30 days: finished orders whose delivery date fell in the 30 days up to today (the copy keeps no finish date). */
export function finishedRecently(orders: readonly Row[], finished: readonly string[], today: string): Map<string | null, number> {
  const from = new Date(Date.parse(today) - 30 * DAY).toISOString().slice(0, 10);
  const out = new Map<string | null, number>();
  for (const o of orders) {
    if (!o.due_date || o.due_date < from || o.due_date > today || !statusIn(o.status, finished)) continue;
    out.set(o.project_id, (out.get(o.project_id) ?? 0) + 1);
    out.set(null, (out.get(null) ?? 0) + 1);
  }
  return out;
}

/** Requirement lines per week (same eight weeks as the due weeks), per project and for all. */
function requirementWeeks(reqs: readonly Req[], weeks: readonly { start: string }[]): Map<string | null, number[]> {
  const out = new Map<string | null, number[]>();
  const first = weeks[0]?.start;
  if (!first) return out;
  const of = (k: string | null) => { let a = out.get(k); if (!a) { a = weeks.map(() => 0); out.set(k, a); } return a; };
  for (const r of reqs) {
    const d = r.requested_date;
    if (!d || d < first) continue;
    const n = Math.floor((Date.parse(d) - Date.parse(first)) / (7 * DAY));
    if (n < 0 || n >= weeks.length) continue;
    of(null)[n]++;
    if (r.project_id) of(r.project_id)[n]++;
  }
  return out;
}

export function buildD365Page(i: BuildInput): D365Page {
  const ei = buildEiData(i);
  const today = i.now.toISOString().slice(0, 10);
  const fin30 = finishedRecently(i.orders, i.finished, today);
  const reqWk = requirementWeeks(i.reqs, ei.weeks);
  const zero = ei.weeks.map(() => 0);
  const progress: D365Progress[] = ei.progress.map((p) => ({
    id: p.id, label: p.label, requested: p.requested, noOrder: p.requested - p.withOrder, inProduction: p.withOrder - p.ended, finished: p.ended,
  }));
  const progOf = new Map(progress.map((p) => [p.id, p]));
  const weeksOf = (orders: readonly number[], key: string | null): D365Week[] => ei.weeks.map((w, n) => ({ start: w.start, orders: orders[n] ?? 0, requirements: (reqWk.get(key) ?? zero)[n] }));

  const projects: D365Project[] = ei.snapshot.map((s) => {
    const d = ei.perProject[s.id];
    return {
      id: s.id, ref: s.ref, erpId: s.contract, name: s.name, customer: s.customer, label: s.contract ?? s.ref ?? s.name,
      requirements: s.requirements, orders: s.orders, open: d?.open ?? 0, late: d?.late ?? 0, ended: d?.ended ?? 0, endedShare: s.endedShare,
    };
  });

  const ended = ei.statuses.filter((s) => s.finished).reduce((t, s) => t + s.count, 0);
  const reqOpenAll = progress.reduce((t, p) => t + p.noOrder + p.inProduction, 0);
  const all: D365View = {
    kpis: { open: ei.totalOrders - ended, late: ei.late.count, reqOpen: reqOpenAll, finished30: fin30.get(null) ?? 0 },
    statuses: ei.statuses, late: ei.late, weeks: weeksOf(ei.weeks.map((w) => w.orders), null),
  };
  const views: Record<string, D365View> = {};
  for (const p of projects) {
    const d = ei.perProject[p.id];
    const pr = progOf.get(p.id);
    views[p.id] = {
      kpis: { open: d?.open ?? 0, late: d?.late ?? 0, reqOpen: pr ? pr.noOrder + pr.inProduction : 0, finished30: fin30.get(p.id) ?? 0 },
      statuses: d?.statuses ?? [], late: { count: d?.late ?? 0, rows: d?.lateRows ?? [] }, weeks: weeksOf(d?.dueWeeks ?? zero, p.id),
    };
  }
  const labelOf = new Map(projects.map((p) => [p.id, p.label]));
  for (const p of progress) p.label = labelOf.get(p.id) ?? p.label;
  return {
    base: {
      today, state: ei.state, asOf: ei.asOf, sample: ei.sample, truncated: ei.truncated,
      projects, progress, byProject: ei.byProject.map((b) => ({ id: b.id, label: labelOf.get(b.id) ?? b.label, open: b.open, late: b.late })),
    },
    all, views,
  };
}
