import { firstWeekday, freeSlot, isDown, isWorkday, lineState, mouldLabel, placementProblem, addDays, weekDays, type OnBoard } from "./rules";
import type { PlanEntry, PlanItem, PlanMould, PlanSettings, PlanStatus, Suggestion } from "./types";
import { WINDOW_WEEKS } from "./types";

// The planners behind the buttons, the Ask bar and the Excel list. Pure: they read the board and answer with places; nothing is stored until a person
// accepts. The order follows the client's own: what the site needs, then type and thickness, then plain or with openings, then big to small.

// ── Days ─────────────────────────────────────────────────────────────────

/** The working days of the weeks the board shows, closed days left out of planning but still shown. */
export function boardWeeks(weekStart: string, s: Pick<PlanSettings, "workingDays">, weeks = WINDOW_WEEKS): string[][] {
  return Array.from({ length: weeks }, (_, i) => weekDays(addDays(weekStart, i * 7), s.workingDays));
}
export const weekFirstDay = (s: Pick<PlanSettings, "workingDays">): number => firstWeekday(s.workingDays);

/** The days a new casting may go on: after today, worked, not closed. */
export const plannableDays = (days: readonly string[], today: string, s: Pick<PlanSettings, "workingDays" | "closedDays">): string[] => days.filter((d) => d > today && isWorkday(d, s));

/** Suggested pieces as if they were on the board, for the rules: a place offered to one piece is not free for another. */
export function suggestedOnBoard(list: readonly Suggestion[], items: ReadonlyMap<string, PlanItem>): OnBoard[] {
  const slot = new Map<string, number>();
  return list.map((s) => {
    const i = items.get(s.element_item_id), k = `${s.mould_id}|${s.plan_date}`, n = (slot.get(k) ?? 0) + 1;
    slot.set(k, n);
    return { id: s.key, mould_id: s.mould_id, plan_date: s.plan_date, slot_no: n, length_m: i?.board === "hollow_core" ? (i.shape.width_mm ?? 0) / 1000 : null, thickness_mm: i?.shape.thickness_mm ?? null, strands: i?.shape.strands ?? null };
  });
}

// ── Groups ───────────────────────────────────────────────────────────────

const typeText = (i: Pick<PlanItem, "type_name" | "type_code">) => i.type_name ?? i.type_code ?? "No type";
const face = (i: Pick<PlanItem, "shape">) => (i.shape.openings === null ? "unknown" : i.shape.openings.some((o) => o.y <= 0) ? "doors" : i.shape.openings.length ? "windows" : "plain");
const FACE_TEXT: Record<string, string> = { doors: ", with doors", windows: ", with windows", plain: ", plain", unknown: "" };

/** The group a planner put the item in, or the one its type, thickness and openings give. */
export function groupKeyOf(i: PlanItem): string {
  if (i.group_key) return i.group_key;
  if (i.board === "hollow_core") return `hc|${i.shape.thickness_mm ?? "?"}|${i.shape.strands ?? "?"}`;
  return `${i.type_code ?? typeText(i)}|${i.shape.thickness_mm ?? "?"}|${face(i)}`;
}
export function groupLabelOf(i: PlanItem): string {
  const t = i.shape.thickness_mm ? `${i.shape.thickness_mm} mm` : "thickness not known";
  if (i.board === "hollow_core") return `${t}, ${i.shape.strands === null ? "strands not known" : `${i.shape.strands} strands`}`;
  return `${typeText(i)}, ${t}${FACE_TEXT[face(i)]}`;
}

export const areaOf = (i: Pick<PlanItem, "shape">): number => ((i.shape.width_mm ?? 0) / 1000) * ((i.shape.height_mm ?? 0) / 1000);
const bigFirst = (a: PlanItem, b: PlanItem) => (a.need_by ?? "9999").localeCompare(b.need_by ?? "9999") || areaOf(b) - areaOf(a) || (b.volume_m3 ?? 0) - (a.volume_m3 ?? 0) || a.sku.localeCompare(b.sku);

export type PlanGroup = { key: string; label: string; items: PlanItem[]; pieces: number; moulds: number };

/** Moulds a group needs: its pieces shared over the casting days, rounded up. */
export const mouldsNeeded = (pieces: number, castingDays: number, castsPerDay = 1): number => Math.ceil(pieces / Math.max(1, castingDays * castsPerDay));

/** What is still to plan, in groups that keep one mould set-up. Items whose drawing is locked are left out. */
export function groupItems(items: readonly PlanItem[], castingDays: number): PlanGroup[] {
  const by = new Map<string, PlanItem[]>();
  for (const i of items) if (i.remaining > 0 && !i.lock) { const k = groupKeyOf(i); by.set(k, [...(by.get(k) ?? []), i]); }
  return [...by].map(([key, list]) => {
    const own = list.find((i) => !i.group_key) ?? list[0];
    const pieces = list.reduce((s, i) => s + i.remaining, 0);
    return { key, label: groupLabelOf(own), items: [...list].sort(bigFirst), pieces, moulds: mouldsNeeded(pieces, castingDays) };
  }).sort((a, b) => (a.items[0].need_by ?? "9999").localeCompare(b.items[0].need_by ?? "9999") || b.pieces - a.pieces || a.label.localeCompare(b.label));
}

// ── Precast: groups onto moulds ──────────────────────────────────────────

export type Board = { moulds: readonly PlanMould[]; entries: readonly OnBoard[]; today: string; settings: PlanSettings };
export type Proposal = { suggestions: Suggestion[]; /** Pieces no place was found for. */ unplaced: number; moulds: number; lastDay: string | null };

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
let seq = 0;
/** A key for a suggestion on the screen. Unique in the page, never stored. */
const newKey = () => `s${++seq}`;

/**
 * Puts the groups on moulds. Each group is cut into as many runs as it needs moulds, big pieces first, and each run goes on one mould on days that follow
 * each other, on the earliest place that holds the whole run. A run that fits nowhere whole is placed piece by piece. `taken` are suggestions already shown.
 */
export function suggestPrecast(groups: readonly PlanGroup[], b: Board, days: readonly string[], castingDays: number, taken: readonly Suggestion[] = []): Proposal {
  const open = plannableDays(days, b.today, b.settings);
  const moulds = b.moulds.filter((m) => m.board === "precast" && m.active);
  const load = new Map<string, number>();
  const at = (m: string, d: string) => `${m}|${d}`;
  const count = (m: string, d: string) => load.get(at(m, d)) ?? 0;
  const gone = new Set(taken.map((t) => t.entry_id).filter(Boolean));
  for (const e of b.entries) if (!gone.has(e.id)) load.set(at(e.mould_id, e.plan_date), count(e.mould_id, e.plan_date) + 1);
  for (const t of taken) load.set(at(t.mould_id, t.plan_date), count(t.mould_id, t.plan_date) + 1);
  const room = (m: PlanMould, d: string) => (isDown(m, d) ? 0 : Math.max(0, m.casts_per_day - count(m.id, d)));

  const out: Suggestion[] = [], used = new Set<string>();
  let unplaced = 0;
  const put = (i: PlanItem, m: PlanMould, d: string, g: PlanGroup, why: string) => {
    load.set(at(m.id, d), count(m.id, d) + 1);
    used.add(m.id);
    out.push({ key: newKey(), element_item_id: i.id, mould_id: m.id, plan_date: d, group: g.key, group_label: g.label, why });
  };
  for (const g of groups) {
    const list = g.items.filter((i) => i.board === "precast").flatMap((i) => Array.from({ length: i.remaining }, () => i));
    if (!list.length) continue;
    const fits = (m: PlanMould, run: readonly PlanItem[]) => run.every((i) => m.accepts.length === 0 || (i.type_code !== null && m.accepts.some((a) => a.toLowerCase() === i.type_code!.toLowerCase())));
    const each = Math.ceil(list.length / Math.max(1, mouldsNeeded(list.length, castingDays)));
    for (let from = 0; from < list.length; from += each) {
      const run = list.slice(from, from + each);
      let best: { m: PlanMould; places: string[] } | null = null;
      for (const m of moulds) {
        if (!fits(m, run)) continue;
        for (let s = 0; s < open.length; s++) {
          const places: string[] = [];
          for (let d = s; d < open.length && places.length < run.length; d++) {
            const n = Math.min(room(m, open[d]), run.length - places.length);
            if (n === 0) break;
            for (let k = 0; k < n; k++) places.push(open[d]);
          }
          if (places.length < run.length) continue;
          if (!best || places[places.length - 1] < best.places[best.places.length - 1]) best = { m, places };
          break;
        }
        if (best && best.places[0] === open[0]) break;
      }
      if (best) { const { m, places } = best; run.forEach((i, k) => put(i, m, places[k], g, `One mould set-up, big to small. ${mouldLabel(m)} is free for ${plural(new Set(places).size, "day")} in a row.`)); continue; }
      for (const i of run) {
        let done = false;
        for (const d of open) { const m = moulds.find((x) => fits(x, [i]) && room(x, d) > 0); if (m) { put(i, m, d, g, "No mould was free for the whole group, so this piece has the nearest free place."); done = true; break; } }
        if (!done) unplaced++;
      }
    }
  }
  return { suggestions: out, unplaced, moulds: used.size, lastDay: out.reduce<string | null>((l, s) => (!l || s.plan_date > l ? s.plan_date : l), null) };
}

// ── Hollow core: slabs onto lines ────────────────────────────────────────

/** Fills the lines of one day. A started line keeps its thickness and strands; an empty one takes the pattern that is needed first, then the longest. */
export function fillLines(items: readonly PlanItem[], b: Board, day: string, taken: readonly Suggestion[] = []): Proposal {
  if (!plannableDays([day], b.today, b.settings).length) return { suggestions: [], unplaced: 0, moulds: 0, lastDay: null };
  const by = new Map(items.map((i) => [i.id, i]));
  const already = new Map<string, number>();
  for (const t of taken) if (!t.entry_id) already.set(t.element_item_id, (already.get(t.element_item_id) ?? 0) + 1);
  const stock = new Map<string, PlanItem[]>();
  for (const i of items) {
    if (i.board !== "hollow_core" || i.lock || !i.shape.width_mm || !i.shape.thickness_mm) continue;
    const n = i.remaining - (already.get(i.id) ?? 0), k = `${i.shape.thickness_mm}|${i.shape.strands}`;
    if (n > 0) stock.set(k, [...(stock.get(k) ?? []), ...Array.from({ length: n }, () => i)]);
  }
  for (const l of stock.values()) l.sort((a, c) => (c.shape.width_mm ?? 0) - (a.shape.width_mm ?? 0));
  const extra: OnBoard[] = taken.filter((t) => t.plan_date === day).map((t) => { const i = by.get(t.element_item_id); return { id: t.key, mould_id: t.mould_id, plan_date: day, slot_no: null, length_m: (i?.shape.width_mm ?? 0) / 1000, thickness_mm: i?.shape.thickness_mm ?? null, strands: i?.shape.strands ?? null }; });
  const out: Suggestion[] = [], used = new Set<string>();
  for (const m of b.moulds.filter((x) => x.board === "hollow_core" && x.active && !isDown(x, day))) {
    const line = lineState(m, day, [...b.entries, ...extra]);
    const key = line.count ? `${line.thickness_mm}|${line.strands}` : [...stock].filter(([, l]) => l.length).sort(([, a], [, c]) => first(a).localeCompare(first(c)) || metres(c) - metres(a))[0]?.[0];
    const list = key ? stock.get(key) : undefined;
    if (!list?.length) continue;
    let left = line.left;
    for (let k = 0; k < list.length;) {
      const i = list[k], len = (i.shape.width_mm ?? 0) / 1000;
      if (len > left + 1e-6 || !(m.accepts.length === 0 || (i.type_code && m.accepts.some((a) => a.toLowerCase() === i.type_code!.toLowerCase())))) { k++; continue; }
      left -= len; list.splice(k, 1); used.add(m.id);
      out.push({ key: newKey(), element_item_id: i.id, mould_id: m.id, plan_date: day, group: `hc|${key}`, group_label: groupLabelOf(i), why: "One thickness and one strand pattern on the line, longest slabs first." });
    }
  }
  return { suggestions: out, unplaced: [...stock.values()].reduce((s, l) => s + l.length, 0), moulds: used.size, lastDay: out.length ? day : null };
}
const first = (l: readonly PlanItem[]) => l.reduce((d, i) => (i.need_by && i.need_by < d ? i.need_by : d), "9999");
const metres = (l: readonly PlanItem[]) => l.reduce((s, i) => s + (i.shape.width_mm ?? 0) / 1000, 0);

// ── A mould that is down ─────────────────────────────────────────────────

/** New places for the pieces on a mould that goes out of use: the same day on another mould first, else the nearest later day. Cast pieces stay. */
export function rehomeMould(mouldId: string, from: string, to: string | null, items: readonly PlanItem[], b: Omit<Board, "entries"> & { entries: readonly PlanEntry[] }, days: readonly string[]): Proposal & { late: number } {
  const down: PlanMould[] = b.moulds.map((m) => (m.id === mouldId ? { ...m, down_from: from, down_to: to } : m));
  const by = new Map(items.map((i) => [i.id, i]));
  const board: OnBoard[] = b.entries.map((e) => ({ ...e }));
  const out: Suggestion[] = [];
  let unplaced = 0, late = 0;
  const self = down.find((m) => m.id === mouldId);
  for (const e of b.entries.filter((x) => x.mould_id === mouldId && x.status !== "cast" && x.plan_date >= from && (to === null || x.plan_date <= to)).sort((a, c) => a.plan_date.localeCompare(c.plan_date))) {
    const item = by.get(e.element_item_id);
    let place: { m: PlanMould; d: string } | null = null;
    if (item) for (const d of days.filter((x) => x >= e.plan_date)) {
      const m = down.find((x) => x.id !== mouldId && placementProblem({ element: { ...item, lock: null }, mould: x, day: d, today: b.today, settings: b.settings, entries: board, movingId: e.id }) === null);
      if (m) { place = { m, d }; break; }
    }
    if (!place) { unplaced++; continue; }
    if (place.d > e.plan_date) late++;
    const at = board.findIndex((x) => x.id === e.id);
    board[at] = { ...board[at], mould_id: place.m.id, plan_date: place.d, slot_no: place.m.board === "precast" ? freeSlot(place.m, place.d, board, e.id) : null };
    out.push({ key: newKey(), element_item_id: e.element_item_id, mould_id: place.m.id, plan_date: place.d, group: "moved", group_label: "Moved pieces", why: `Moved from ${self ? mouldLabel(self) : "a mould"}, which is down.`, entry_id: e.id });
  }
  return { suggestions: out, unplaced, late, moulds: new Set(out.map((s) => s.mould_id)).size, lastDay: out.reduce<string | null>((l, s) => (!l || s.plan_date > l ? s.plan_date : l), null) };
}

// ── Figures ──────────────────────────────────────────────────────────────

export type PlanCounts = Record<PlanStatus, number> & { suggested: number; none: number; total: number };
export const emptyCounts = (): PlanCounts => ({ planned: 0, released: 0, cast: 0, repair: 0, suggested: 0, none: 0, total: 0 });
const LETTER: Record<string, PlanStatus> = { p: "planned", r: "released", c: "cast", x: "repair" };
export const stateOfPiece = (i: Pick<PlanItem, "states">, n: number): PlanStatus | "none" => LETTER[i.states[n - 1]] ?? "none";

/** How far a set of items is, piece by piece. Suggested pieces are counted apart from what is not planned. */
export function progressOf(items: readonly PlanItem[], suggestions: readonly Suggestion[] = []): PlanCounts {
  const c = emptyCounts(), ids = new Set(items.map((i) => i.id));
  for (const i of items) for (let n = 1; n <= i.pieces; n++) { c[stateOfPiece(i, n)]++; c.total++; }
  c.suggested = Math.min(c.none, suggestions.filter((s) => !s.entry_id && ids.has(s.element_item_id)).length);
  c.none -= c.suggested;
  return c;
}

export type DayStat = PlanCounts & { day: string; volume_m3: number };
export function dayStat(day: string, entries: readonly PlanEntry[], suggestions: readonly Suggestion[], items: ReadonlyMap<string, PlanItem>): DayStat {
  const c = { ...emptyCounts(), day, volume_m3: 0 };
  for (const e of entries) if (e.plan_date === day) { c[e.status]++; c.total++; c.volume_m3 += e.volume_m3 ?? 0; }
  for (const s of suggestions) if (s.plan_date === day && !s.entry_id) { c.suggested++; c.total++; c.volume_m3 += items.get(s.element_item_id)?.volume_m3 ?? 0; }
  c.volume_m3 = Math.round(c.volume_m3 * 10) / 10;
  return c;
}

/** Castings the plant can take on a day: the moulds in use, each with its castings. */
export const dayCapacity = (moulds: readonly PlanMould[], day: string): number => moulds.filter((m) => m.board === "precast" && m.active && !isDown(m, day)).reduce((s, m) => s + m.casts_per_day, 0);

// ── Buildings ────────────────────────────────────────────────────────────

export type PlanBuilding = { projectId: string; building: string; label: string; sides: string[]; items: PlanItem[]; pieces: number };
const natural = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/** The buildings the precast items name, the one with the most pieces first. An item with no building belongs to its project as a whole ("" as the name). */
export function buildingsOf(items: readonly PlanItem[]): PlanBuilding[] {
  const by = new Map<string, PlanBuilding>();
  for (const i of items) {
    if (i.board !== "precast") continue;
    const building = i.building ?? "", key = `${i.project_id}|${building}`;
    const b = by.get(key) ?? { projectId: i.project_id, building, label: building ? `${i.project_name}, ${building}` : i.project_name, sides: [], items: [], pieces: 0 };
    b.items.push(i); b.pieces += i.pieces;
    if (i.side && !b.sides.includes(i.side)) b.sides.push(i.side);
    by.set(key, b);
  }
  return [...by.values()].map((b) => ({ ...b, sides: b.sides.sort(natural.compare) })).sort((a, b) => Number(b.sides.length > 0) - Number(a.sides.length > 0) || b.pieces - a.pieces || a.label.localeCompare(b.label));
}

/** The building the screen is on: the picked one, else the first of the picked project, else the first. */
export function currentBuilding(list: readonly PlanBuilding[], ui: { projectId: string | null; building: string | null }): PlanBuilding | null {
  const own = ui.projectId ? list.filter((b) => b.projectId === ui.projectId) : list;
  return own.find((b) => ui.building !== null && b.building === ui.building) ?? own[0] ?? null;
}
