import { addDays, isDown, lineState, mouldLabel, tableLabel, weekdayOf } from "@/lib/productionPlan/rules";
import { groupKeyOf, plannableDays, type PlanBuilding, type PlanCounts } from "@/lib/productionPlan/planners";
import type { PlanEntry, PlanItem, PlanMould, PlanSettings, SiteNeed, Suggestion } from "@/lib/productionPlan/types";

// What the dashboard, Need and Group screens say, worked out once and pure so the tests can hold every sentence. Every figure comes from planners.ts
// and rules.ts; nothing here counts pieces a second way.

const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MS_DAY = 86_400_000;

export const daysBetween = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / MS_DAY);
export const shortDate = (day: string): string => `${Number(day.slice(8, 10))} ${MONTH[Number(day.slice(5, 7)) - 1]}`;
export const dayFull = (day: string): string => `${WEEKDAY[weekdayOf(day)]} ${shortDate(day)}`;
export const dayShort = (day: string, today: string): string => (day === today ? "Today" : `${WEEKDAY[weekdayOf(day)]} ${Number(day.slice(8, 10))}`);
export const noun = (n: number, one: string, many = `${one}s`): string => (n === 1 ? one : many);

// ── Needs you ────────────────────────────────────────────────────────────────────────────────────────────────────────

export type NeedAct =
  | { kind: "need"; projectId: string; building: string; side: string }
  | { kind: "drawer"; drawer: "suggested" | "plant" | "todo" }
  | { kind: "lines"; day: string }
  | { kind: "piece"; itemId: string; entryId?: string };

export type NeedRow = { id: string; n: number; title: string; detail: string; bad: boolean; act: NeedAct };

export type NeedsInput = {
  /** The items the screen's filters let through. */
  items: readonly PlanItem[];
  /** Every piece on the board: the lines of the next day need all of them, whatever the filter. */
  entries: readonly PlanEntry[];
  suggestions: readonly Suggestion[];
  moulds: readonly PlanMould[];
  needs: readonly SiteNeed[];
  today: string;
  settings: Pick<PlanSettings, "workingDays" | "closedDays">;
  ordersWired: boolean;
  limit?: number;
};

export const nextWorkday = (today: string, s: Pick<PlanSettings, "workingDays" | "closedDays">): string | null =>
  plannableDays(Array.from({ length: 21 }, (_, i) => addDays(today, i + 1)), today, s)[0] ?? null;

const sizeKnown = (i: PlanItem): boolean => (i.board === "hollow_core" ? !!(i.shape.width_mm && i.shape.thickness_mm) : !!(i.shape.width_mm && i.shape.height_mm));
const listOf = (names: string[]): string => (names.length > 3 ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more` : names.join(", "));

/** What wants a person, most urgent first: a late site need, a mould down, a piece past its day or refused by D365, then what is waiting to be done. */
export function needsYou(p: NeedsInput): NeedRow[] {
  const ids = new Set(p.items.map((i) => i.id));
  const mine = p.entries.filter((e) => ids.has(e.element_item_id));
  const suggested = p.suggestions.filter((s) => !s.entry_id && ids.has(s.element_item_id));
  const late: (NeedRow & { days: number })[] = [], toPlan: (NeedRow & { by: string })[] = [], rows: NeedRow[] = [];

  for (const n of p.needs) {
    const its = p.items.filter((i) => i.board === "precast" && i.project_id === n.project_id && (i.building ?? "") === n.building && (i.side ?? "") === n.side);
    if (!its.length) continue;
    const own = new Set(its.map((i) => i.id)), remaining = its.reduce((s, i) => s + i.remaining, 0);
    const last = mine.filter((e) => own.has(e.element_item_id)).reduce<string | null>((l, e) => (!l || e.plan_date > l ? e.plan_date : l), null);
    const reach = remaining > 0 ? (last && last > p.today ? last : p.today) : last;
    const label = n.side || n.building || its[0].project_name, where = n.building && n.side ? `${n.building}: ` : "";
    const act: NeedAct = { kind: "need", projectId: n.project_id, building: n.building, side: n.side };
    const days = reach ? daysBetween(n.need_by, reach) : 0;
    if (days > 0) {
      const tail = remaining > 0 ? `, ${remaining} ${noun(remaining, "piece")} still to plan` : "";
      late.push({ id: `late:${n.project_id}|${n.building}|${n.side}`, n: days, title: `${noun(days, "day")} late on ${label}`, detail: `${where}Last piece ${shortDate(reach!)}, site needs it ${shortDate(n.need_by)}${tail}`, bad: true, act, days });
    } else if (remaining > 0) {
      toPlan.push({ id: `plan:${n.project_id}|${n.building}|${n.side}`, n: remaining, title: `${noun(remaining, "piece")} to plan on ${label}`, detail: `${where}Site needs ${remaining === 1 ? "it" : "them"} ${shortDate(n.need_by)}`, bad: false, act, by: n.need_by });
    }
  }
  rows.push(...late.sort((a, b) => b.days - a.days));

  const down = p.moulds.filter((m) => m.active && (isDown(m, p.today) || isDown(m, nextWorkday(p.today, p.settings) ?? p.today)));
  if (down.length) rows.push({ id: "down", n: down.length, title: `${noun(down.length, "mould")} down`, detail: listOf(down.map(mouldLabel)), bad: true, act: { kind: "drawer", drawer: "plant" } });

  const passed = mine.filter((e) => (e.status === "planned" || e.status === "released") && e.plan_date < p.today).sort((a, b) => a.plan_date.localeCompare(b.plan_date));
  if (passed.length) rows.push({ id: "passed", n: passed.length, title: `${noun(passed.length, "piece")} past ${passed.length === 1 ? "its" : "their"} casting day, not marked cast`, detail: `Oldest: ${passed[0].sku}, ${shortDate(passed[0].plan_date)}`, bad: true, act: { kind: "piece", itemId: passed[0].element_item_id, entryId: passed[0].id } });

  const refused = mine.filter((e) => e.erp_state === "failed");
  if (refused.length) rows.push({ id: "refused", n: refused.length, title: `${noun(refused.length, "piece")} refused by D365`, detail: refused[0].erp_error ?? refused[0].sku, bad: true, act: { kind: "piece", itemId: refused[0].element_item_id, entryId: refused[0].id } });

  if (suggested.length) rows.push({ id: "suggested", n: suggested.length, title: `suggested ${noun(suggested.length, "piece")} to accept`, detail: "On the board, waiting for you", bad: false, act: { kind: "drawer", drawer: "suggested" } });

  rows.push(...toPlan.sort((a, b) => a.by.localeCompare(b.by)));

  const next = nextWorkday(p.today, p.settings);
  if (next && p.items.some((i) => i.board === "hollow_core" && i.remaining > 0 && !i.lock && sizeKnown(i))) {
    const free = p.moulds.filter((m) => m.board === "hollow_core" && m.active && !isDown(m, next)).filter((m) => lineState(m, next, p.entries).count === 0);
    if (free.length) rows.push({ id: "lines", n: free.length, title: `hollow-core ${noun(free.length, "line")} free on ${dayFull(next)}`, detail: `${Math.round(free.reduce((s, m) => s + lineState(m, next, p.entries).length, 0))} m can still be cast, slabs are waiting`, bad: false, act: { kind: "lines", day: next } });
  }

  const waiting = p.ordersWired ? mine.filter((e) => e.erp_state === "waiting") : [];
  if (waiting.length) rows.push({ id: "waiting", n: waiting.length, title: `${noun(waiting.length, "piece")} released, waiting for D365`, detail: `First: ${waiting[0].sku}`, bad: false, act: { kind: "piece", itemId: waiting[0].element_item_id, entryId: waiting[0].id } });

  const unsized = p.items.filter((i) => i.remaining > 0 && !i.lock && !sizeKnown(i));
  if (unsized.length) rows.push({ id: "size", n: unsized.length, title: `${noun(unsized.length, "item")} without a size`, detail: "Read the size from the drawing, or type it", bad: false, act: { kind: "piece", itemId: unsized[0].id } });

  const locked = p.items.filter((i) => i.lock && i.remaining > 0);
  if (locked.length) rows.push({ id: "locked", n: locked.length, title: `${noun(locked.length, "item waits", "items wait")} for an approved drawing`, detail: locked[0].lock ?? "", bad: false, act: { kind: "drawer", drawer: "todo" } });

  return rows.slice(0, p.limit ?? 4);
}

// ── The band of all tables ───────────────────────────────────────────────────────────────────────────────────────────

export type BandColumn = { key: string; label: string; a: PlanMould | null; b: PlanMould | null };

/** One column per casting table with its moulds A and B, then a column for each mould that is not on a numbered table. */
export function bandColumns(moulds: readonly PlanMould[]): BandColumn[] {
  const tables = new Map<number, BandColumn>(), extra: BandColumn[] = [];
  const pre = moulds.filter((m) => m.board === "precast" && m.active).sort((x, y) => (x.table_no ?? 1e9) - (y.table_no ?? 1e9) || (x.slot ?? "").localeCompare(y.slot ?? "") || x.sort_order - y.sort_order);
  for (const m of pre) {
    if (m.table_no === null) { extra.push({ key: m.id, label: mouldLabel(m), a: m, b: null }); continue; }
    const col = tables.get(m.table_no) ?? { key: `t${m.table_no}`, label: tableLabel(m.table_no, [m]), a: null, b: null };
    tables.set(m.table_no, col);
    const wantsB = (m.slot ?? "").toUpperCase() === "B";
    if (wantsB && !col.b) col.b = m;
    else if (!col.a) col.a = m;
    else if (!col.b) col.b = m;
    else extra.push({ key: m.id, label: mouldLabel(m), a: m, b: null });
  }
  return [...tables.values(), ...extra];
}

// ── Buildings, sides and the need ────────────────────────────────────────────────────────────────────────────────────

/** What a side says in words, beside its button. */
export function sideWord(c: PlanCounts): string {
  if (c.total === 0) return "No pieces";
  if (c.cast === c.total) return "All cast";
  if (c.none === 0 && c.suggested === 0) return "All planned";
  if (c.none === 0) return `${c.suggested} suggested`;
  return `${c.none + c.suggested} to plan`;
}

export type BuildingPatch = { building: string; side: null; projectId?: string };
/** The screen change for a picked building. The project is only fixed when two projects both name a building the same. */
export function buildingPatch(list: readonly PlanBuilding[], key: string): BuildingPatch | null {
  const b = list.find((x) => buildingKey(x) === key);
  if (!b) return null;
  return list.filter((x) => x.building === b.building).length > 1 ? { building: b.building, side: null, projectId: b.projectId } : { building: b.building, side: null };
}
export const buildingKey = (b: Pick<PlanBuilding, "projectId" | "building">): string => `${b.projectId}|${b.building}`;

/** The side a site date is saved for: the picked side, or "" when the building has no sides at all. Null = pick a side first. */
export const needSideFor = (b: Pick<PlanBuilding, "sides"> | null, side: string | null): string | null =>
  !b ? null : side && b.sides.includes(side) ? side : b.sides.length === 0 ? "" : null;

/** Precast items of one building and side. No building = every precast item. */
export const scopeItems = (items: readonly PlanItem[], b: Pick<PlanBuilding, "projectId" | "building"> | null, side: string | null): PlanItem[] =>
  items.filter((i) => i.board === "precast" && (!b || (i.project_id === b.projectId && (i.building ?? "") === b.building)) && (!side || i.side === side));

// ── Group ────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The day the last casting falls on when the pieces are cast over `castingDays` working days from tomorrow. */
export const lastCastDay = (today: string, castingDays: number, s: Pick<PlanSettings, "workingDays" | "closedDays">): string | null =>
  plannableDays(Array.from({ length: Math.max(60, castingDays * 3) }, (_, i) => addDays(today, i + 1)), today, s)[Math.max(1, castingDays) - 1] ?? null;

/** The last cast day against the day the site needs the pieces, in plain words. */
export function gapWords(last: string | null, need: string | null): { text: string; late: boolean } {
  if (!last) return { text: "No working day is left to cast on", late: true };
  if (!need) return { text: `Last cast ${shortDate(last)}. No site date set`, late: false };
  const gap = daysBetween(last, need);
  if (gap < 0) return { text: `Last cast ${shortDate(last)}, ${-gap} ${noun(-gap, "day")} too late`, late: true };
  if (gap === 0) return { text: `Last cast ${shortDate(last)}, the day the site needs it`, late: false };
  return { text: `Last cast ${shortDate(last)}, ${gap} ${noun(gap, "day")} before the site needs it`, late: false };
}

/** What to save when a drawing is put in a group: its own group is no override at all. */
export const groupPatch = (item: PlanItem, key: string): string | null => (key === groupKeyOf({ ...item, group_key: null }) ? null : key);
