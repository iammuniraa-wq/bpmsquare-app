// The drawing-to-site home: the shapes its blocks draw and the small pure rules behind them (no I/O, no clock of its own). The loader that
// fills them is drawingToSite.server.ts; every figure there is a count of this workspace's own rows or of the D365 read-back copy.

import { ROUTES } from "@/lib/constants";
import type { StatusBar } from "@/lib/erpInsights/aggregate";
import type { EiLateRow, ConnState } from "@/lib/erpInsights/types";

export type DtsProject = {
  id: string;
  ref: string | null;
  name: string;
  /** The ERP project id (P26/29), shown beside the ref. */
  erpId: string | null;
  customer: string | null;
  orders: number;
  open: number;
  late: number;
  /** Finished share of the project's orders, 0..1; null when it has none. */
  endedShare: number | null;
  /** Requirement lines read so far. */
  requirements: number;
};

export type DtsEngineering = {
  /** Drawings added this week. */
  addedThisWeek: number;
  /** Revisions waiting for an engineer's release. */
  inReview: number;
  oldestReviewDays: number | null;
  next: { id: string; label: string } | null;
  /** Released drawings whose item and BOM were never sent to D365. */
  notSent: number;
  /** Item and BOM sent to D365 and waiting for approval there. */
  bomWaiting: number;
  /** Item and BOM sent (waiting, approved or final). */
  sent: number;
};

export type DtsOrders = { total: number; open: number; late: number; ended: number; statuses: StatusBar[] };

export type DtsRequirements = {
  /** Requirement lines read so far. */
  lines: number;
  /** True until every linked project's requirements have been read once. */
  loading: boolean;
  readProjects: number;
  linkedProjects: number;
};

export type DtsPreAward = {
  /** Customer messages still marked new in the shared inbox; null when the inbox is not in this workspace or not visible to this person. */
  enquiries: number | null;
  tenders: { count: number; value: number; currency: string } | null;
  /** Customer purchase orders recorded in the last 30 days; when exactly one, the deal it belongs to. */
  customerPos: { count: number; dealId: string | null } | null;
};

export type DtsLate = { count: number; ofOpen: number; oldest: EiLateRow | null; byProject: { id: string; label: string; late: number }[]; others: number };

export type DtsData = {
  today: string;
  projectCount: number;
  /** The chosen project, or null for all. */
  project: DtsProject | null;
  projects: DtsProject[];
  state: ConnState | "off";
  asOf: string | null;
  sample: boolean;
  truncated: boolean;
  engineering: DtsEngineering | null;
  requirements: DtsRequirements | null;
  orders: DtsOrders | null;
  late: DtsLate | null;
  dueWeeks: { start: string; orders: number }[] | null;
  siteReceiptsThisWeek: number | null;
  preAward: DtsPreAward;
  ask: boolean;
  /** Show the site-receipts figure and link only for a person who may open them. */
  canSite: boolean;
  canDrawings: boolean;
  canProjects: boolean;
  canPipeline: boolean;
  canInbox: boolean;
  /** May open Visualize production orders (module + workcenter); the D365 steps link there only then. */
  canProduction: boolean;
  isAdmin: boolean;
};

/** The parts of the home that change with the project filter. */
export type DtsView = Pick<DtsData, "project" | "engineering" | "requirements" | "orders" | "late" | "dueWeeks" | "siteReceiptsThisWeek">;

/** The all-projects page plus every project's view, so choosing a project is instant in the browser. `initial` is the project the address named. */
export type DtsBundle = { base: DtsData; views: Record<string, DtsView>; initial: string | null };

/** The page for one project (or all, for null): the base with that project's view laid over it. An unknown id shows all. */
export function viewOf(b: DtsBundle, projectId: string | null): DtsData {
  const v = projectId ? b.views[projectId] : undefined;
  return v ? { ...b.base, ...v } : b.base;
}

const DAY = 86_400_000;

/** Whole days between an ISO timestamp and now, never negative. */
export const ageDays = (iso: string | null | undefined, now: Date): number | null => {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? Math.max(0, Math.floor((now.getTime() - t) / DAY)) : null;
};

/** Monday 00:00 UTC of the week of `now`, as an ISO timestamp (the start of "this week"). */
export function weekStartIso(now: Date): string {
  const day = (now.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - day)).toISOString();
}

/** Only a project id this workspace's own list contains is a filter; anything else in the address is ignored. */
export function pickProject(param: string | string[] | undefined, known: readonly { id: string }[]): string | null {
  const v = Array.isArray(param) ? param[0] : param;
  return v && known.some((p) => p.id === v) ? v : null;
}

/** The address of the home for a project (or all); the choice lives in the URL so a reload or a shared link keeps it. */
export const homeHref = (projectId: string | null): string => (projectId ? `${ROUTES.dashboard}?project=${encodeURIComponent(projectId)}` : ROUTES.dashboard);

/** Drawings list address, carrying the project filter when one is chosen. */
export function drawingsHref(view: string | null, projectId: string | null): string {
  const p = new URLSearchParams();
  if (view) p.set("view", view);
  if (projectId) p.set("project", projectId);
  const q = p.toString();
  return q ? `${ROUTES.drawings}?${q}` : ROUTES.drawings;
}

/** Visualize production orders, opened on the list filtered the way a dashboard step means it. */
export function productionHref(f: { late?: boolean; stage?: number; project: string | null }): string {
  const p = new URLSearchParams();
  if (f.late) p.set("late", "1");
  if (f.stage !== undefined) p.set("stage", String(f.stage));
  if (f.project) p.set("project", f.project);
  p.set("tab", "list");
  return `${ROUTES.productionOrders}?${p.toString()}`;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The project an answer is about: the first project whose ref or ERP id appears in the text (question, title or a row). Null when none does; nothing is guessed. */
export function projectInText(text: string, projects: readonly Pick<DtsProject, "id" | "ref" | "erpId">[]): string | null {
  const t = text.toLowerCase();
  for (const p of projects) {
    for (const key of [p.ref, p.erpId]) {
      if (!key) continue;
      if (new RegExp(`(^|[^a-z0-9])${escapeRe(key.toLowerCase())}($|[^a-z0-9])`).test(t)) return p.id;
    }
  }
  return null;
}

/** Suggested questions: built from the page's own state, and only ones the read-back sources can answer. */
export function suggestions(top: Pick<DtsProject, "ref" | "erpId"> | null, filtered: boolean): string[] {
  const label = top?.erpId ?? top?.ref ?? null;
  const first = label ? `How far is ${label} from requirement to finished?` : "How many production orders are open?";
  const base = [first, "What is the oldest late order?", "Which projects have the most late orders?", "How many orders are due in the next 2 weeks?"];
  return filtered ? base.filter((q) => !q.startsWith("Which projects")) : base;
}

/** The question a block's Ask about this pre-fills, scoped to the chosen project when there is one. */
export function askAbout(topic: "late" | "due" | "status" | "requirement", project: Pick<DtsProject, "ref" | "erpId"> | null): string {
  const of = project ? ` for ${project.erpId ?? project.ref ?? "this project"}` : "";
  switch (topic) {
    case "late": return `What is the oldest late order${of}?`;
    case "due": return `How many production orders are due in the next 2 weeks${of}?`;
    case "status": return `How many production orders are in each status${of}?`;
    case "requirement": return `How many requirement lines have no production order yet${of}?`;
  }
}

/** "7 Dec" for a week bar. */
export const weekLabel = (iso: string): string => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

/** A count with thousands separators; one place so every figure reads the same. */
export const n0 = (n: number): string => n.toLocaleString("en-US");
