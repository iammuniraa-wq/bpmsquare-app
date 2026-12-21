import { addDays, isIsoDay } from "@/lib/productionPlan/rules";
import { plannableDays } from "@/lib/productionPlan/planners";
import type { BoardKind, PlanBoard, PlanItem } from "@/lib/productionPlan/types";
import { PLAN_VIEWS } from "@/lib/productionPlan/types";
import type { PlanUi } from "./planStore";

// Pure helpers of the Production plan screen: the starting state, the address it is mirrored in, words for days and counts.

export const plural = (n: number, w: string): string => `${n} ${w}${n === 1 ? "" : "s"}`;

const parts = (day: string, o: Intl.DateTimeFormatOptions) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { ...o, timeZone: "UTC" }).replace(",", "");
/** Mon 21 Dec */
export const dayShort = (d: string): string => parts(d, { weekday: "short", day: "numeric", month: "short" });
/** Monday 21 December */
export const dayLong = (d: string): string => parts(d, { weekday: "long", day: "numeric", month: "long" });
/** 21 Dec */
export const dateShort = (d: string): string => parts(d, { day: "numeric", month: "short" });
/** Today, or Mon 21 */
export const dayName = (d: string, today: string): string => (d === today ? "Today" : parts(d, { weekday: "short", day: "numeric" }));

export const pickDay = (days: readonly string[], today: string): string => (days.includes(today) ? today : days[0] ?? today);

export const weekLabel = (data: Pick<PlanBoard, "weeks" | "today">, i: number): string => {
  const w = data.weeks[i] ?? [];
  return w.includes(data.today) ? "This week" : w.length ? `From ${dateShort(w[0])}` : "Week";
};

/** The filters of the screen, in one place: the list, the board, the counts and what gets suggested all follow them. */
export const inFilters = (i: PlanItem, ui: Pick<PlanUi, "projectId" | "thickness" | "strands">): boolean =>
  (ui.projectId === null || i.project_id === ui.projectId) && (ui.thickness === null || i.shape.thickness_mm === ui.thickness) && (ui.strands === null || i.shape.strands === ui.strands);

/** The hollow-core board shows a day that can still be planned: from a day that has passed or is running, the next working day the board holds. */
function lineDay(ui: PlanUi, data: Pick<PlanBoard, "weeks" | "today" | "settings">): PlanUi {
  if (ui.view !== "plan" || ui.board !== "hollow_core" || ui.day > data.today) return ui;
  for (let i = ui.week; i < data.weeks.length; i++) {
    const day = plannableDays(data.weeks[i], data.today, data.settings)[0];
    if (day) return { ...ui, week: i, day };
  }
  return ui;
}

type Params = { get(key: string): string | null };

/** The week the address names: a day inside it, or its number. Anything else is the first week. */
export function weekIndex(raw: string | null, weeks: readonly (readonly string[])[]): number {
  if (!raw) return 0;
  if (isIsoDay(raw)) { const i = weeks.findIndex((w) => w.includes(raw) || (w.length > 0 && raw >= w[0] && raw <= addDays(w[0], 6))); return i < 0 ? 0 : i; }
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 && n < weeks.length ? n : 0;
}

export function initialUi(data: PlanBoard, q: Params, projectProp: string | null): PlanUi {
  const view = PLAN_VIEWS.find((v) => v === q.get("view")) ?? "plan";
  const board: BoardKind = q.get("board") === "hollow_core" ? "hollow_core" : "precast";
  const week = weekIndex(q.get("week"), data.weeks);
  const fromUrl = q.get("project");
  const known = (id: string | null) => (id && data.projects.some((p) => p.id === id) ? id : null);
  return lineDay({
    view, board, week, day: pickDay(data.weeks[week] ?? [], data.today), projectId: known(fromUrl) ?? known(projectProp),
    thickness: null, strands: null, building: null, side: null, castingDays: 10, names: false, full: false, folded: false, drawer: null, pick: null, find: "",
  }, data);
}

/** The address of the screen: only what differs from the start, so a plain link stays clean. */
export function urlFor(ui: Pick<PlanUi, "view" | "board" | "week" | "projectId">, weeks: readonly (readonly string[])[], today: string, search: string): string {
  const p = new URLSearchParams(search);
  const set = (k: string, v: string | null) => { if (v === null) p.delete(k); else p.set(k, v); };
  set("view", ui.view === "plan" ? null : ui.view);
  set("board", ui.board === "precast" ? null : ui.board);
  const shown = weeks[ui.week] ?? [];
  set("week", shown.length && !shown.includes(today) ? shown[0] : null);
  set("project", ui.projectId);
  const s = p.toString();
  return s ? `?${s}` : "";
}

/** Applies a change to the screen's state and keeps it consistent: a new week brings its day, full screen folds the bar, a new view clears what is held. */
export function applyUi(prev: PlanUi, patch: Partial<PlanUi>, data: Pick<PlanBoard, "weeks" | "today" | "settings">): PlanUi {
  const next: PlanUi = { ...prev, ...patch };
  if (next.week < 0 || next.week >= Math.max(1, data.weeks.length)) next.week = 0;
  if (next.week !== prev.week && patch.day === undefined) {
    const days = data.weeks[next.week] ?? [];
    if (!days.includes(next.day)) next.day = pickDay(days, data.today);
  }
  if (patch.full !== undefined && patch.full !== prev.full && patch.folded === undefined) next.folded = patch.full;
  if (patch.view !== undefined && patch.view !== prev.view) {
    if (patch.pick === undefined) next.pick = null;
    if (patch.drawer === undefined) next.drawer = null;
  }
  if (patch.board !== undefined && patch.board !== prev.board && patch.pick === undefined) next.pick = null;
  // The strand filter belongs to the hollow-core board: kept anywhere else it would hide every panel.
  if (next.view !== "plan" || next.board !== "hollow_core") next.strands = null;
  const toLines = next.view === "plan" && next.board === "hollow_core" && (prev.view !== "plan" || prev.board !== "hollow_core");
  return toLines && patch.day === undefined ? lineDay(next, data) : next;
}

