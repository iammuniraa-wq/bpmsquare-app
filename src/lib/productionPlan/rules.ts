import type { BoardKind, DetailField, DetailSource, PieceShape, PlanEntry, PlanItem, PlanMould, PlanSettings } from "./types";
import { DEFAULT_WORKING_DAYS } from "./types";

// The placement rules of the plant board, pure so the screen, the routes and the tests share one answer. A piece goes on a mould when the
// drawing behind it is approved, the mould takes its type and the day has a free place: one of the mould's castings, or the metres left on a
// hollow-core line of the same thickness and strands. Hours are information, never a limit. Messages are plain words for the planner.

export const FALLBACK_HOURS = 1;
export const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

// ── Days ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

const MS_DAY = 86_400_000;
const utc = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export const isIsoDay = (v: unknown): v is string => typeof v === "string" && ISO_DAY.test(v) && iso(utc(v)) === v;
export const addDays = (day: string, n: number): string => iso(utc(day) + n * MS_DAY);
export const weekdayOf = (day: string): number => new Date(utc(day)).getUTCDay();

/** The weekday a working week begins on: the working day that follows the longest rest. Saturday to Thursday starts on Saturday (6). */
export function firstWeekday(workingDays: readonly number[]): number {
  const set = new Set(workingDays);
  let best = 0, rest = -1;
  for (let d = 0; d < 7; d++) {
    if (!set.has(d)) continue;
    let gap = 0;
    while (gap < 7 && !set.has((d + 6 - gap) % 7)) gap++;
    if (gap > rest) { rest = gap; best = d; }
  }
  return best;
}

/** The first day of the working week `day` falls in. `first` is the weekday it begins on (0 = Sunday). */
export const weekStartOf = (day: string, first = 0): string => addDays(day, -((weekdayOf(day) - first + 7) % 7));

/** The working days of the week that starts on `weekStart`, in date order. An empty set reads as all seven days. */
export function weekDays(weekStart: string, workingDays: readonly number[]): string[] {
  const set = workingDays.length ? new Set(workingDays) : new Set([0, 1, 2, 3, 4, 5, 6]);
  return Array.from({ length: 7 }, (_, i) => addDays(weekStart, i)).filter((d) => set.has(weekdayOf(d)));
}

/** ISO week number of a day. */
export function isoWeek(day: string): number {
  const t = new Date(utc(day));
  const dow = (t.getUTCDay() + 6) % 7;
  t.setUTCDate(t.getUTCDate() - dow + 3);
  const first = new Date(Date.UTC(t.getUTCFullYear(), 0, 4));
  return 1 + Math.round(((t.getTime() - first.getTime()) / MS_DAY - 3 + ((first.getUTCDay() + 6) % 7)) / 7);
}

// ── What an element needs ───────────────────────────────────────────────────────────────────────────────────────────

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Hours of one piece: the sum of the operations of the item's route. Null = the item has no route hours. */
export function hoursOfRoute(route: unknown): number | null {
  if (!Array.isArray(route)) return null;
  const total = route.reduce<number>((s, o) => s + (o && typeof o === "object" && Number.isFinite(Number((o as { hours?: unknown }).hours)) ? Number((o as { hours: unknown }).hours) : 0), 0);
  return total > 0 ? round2(total) : null;
}

/** Steel of one piece in tonnes, from the schedule columns the rules already read: reinforcement in kilograms, strand in tonnes. Null = the schedule says nothing. */
export function steelOfAttrs(attrs: Record<string, unknown> | null | undefined): number | null {
  if (!attrs) return null;
  let t = 0, seen = false;
  for (const [k, v] of Object.entries(attrs)) {
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0) continue;
    if (/\(kgs?\)/i.test(k)) { t += n / 1000; seen = true; }
    else if (/strand.*\(tons?\)/i.test(k)) { t += n; seen = true; }
  }
  return seen ? Math.round(t * 10_000) / 10_000 : null;
}

/** Why the drawing behind an item blocks planning. The approval is optional: none asked never blocks. */
export function elementLock(input: { revisionStatus: string | null; approval: "pending" | "approved" | "rejected" | null }): { lock: string; why: string } | null {
  if (input.revisionStatus === "draft" || input.revisionStatus === "in_review") return { lock: "Drawing not released", why: `This drawing is ${input.revisionStatus === "draft" ? "still a draft" : "still in review"}. Release it, then the piece can be planned.` };
  if (input.revisionStatus !== "released") return { lock: "Drawing not released", why: "The drawing revision this item was made from is no longer the released one. Create the items again from the new revision." };
  if (input.approval === "pending") return { lock: "Drawing not approved", why: "An approval was asked for this drawing and has not been answered yet." };
  if (input.approval === "rejected") return { lock: "Drawing not approved", why: "The approval of this drawing was rejected. Make a new revision first." };
  return null;
}

// ── Settings ─────────────────────────────────────────────────────────────

const dayList = (v: unknown): number[] | null => (Array.isArray(v) ? [...new Set(v.filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6))] : null);

/** What the workspace saved over the starting values of its extension. An empty set of working days is never kept. */
export function resolvePlanSettings(raw: unknown, defaults: Partial<PlanSettings> | null): PlanSettings {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const days = dayList(o.workingDays);
  const closed = Array.isArray(o.closedDays) ? [...new Set(o.closedDays.filter(isIsoDay))].sort().slice(0, 400) : defaults?.closedDays ?? [];
  const hc = Array.isArray(o.hollowCoreTypes) ? [...new Set(o.hollowCoreTypes.map((t) => String(t).trim().toUpperCase()).filter((t) => t && t.length <= 30))].slice(0, 40) : defaults?.hollowCoreTypes ?? [];
  return { workingDays: days?.length ? days : defaults?.workingDays?.length ? [...defaults.workingDays] : [...DEFAULT_WORKING_DAYS], closedDays: [...closed], hollowCoreTypes: [...hc] };
}

export const isWorkday = (day: string, s: Pick<PlanSettings, "workingDays" | "closedDays">): boolean => s.workingDays.includes(weekdayOf(day)) && !s.closedDays.includes(day);

/** The board an item belongs to: what a person said, else its type code, else the words of its type. */
export const boardOf = (said: BoardKind | null | undefined, typeCode: string | null, typeName: string | null, hollowCoreTypes: readonly string[]): BoardKind =>
  said ?? (typeCode && hollowCoreTypes.includes(typeCode.toUpperCase()) ? "hollow_core" : /hollow[\s-]?core/i.test(typeName ?? "") ? "hollow_core" : "precast");

// ── Placement ────────────────────────────────────────────────────────────

export const mouldTakes = (m: Pick<PlanMould, "accepts">, typeCode: string | null): boolean =>
  m.accepts.length === 0 || (typeCode !== null && m.accepts.some((a) => a.toLowerCase() === typeCode.toLowerCase()));

/** Out of use on that day. No first day = never down; no last day = until it is switched back. */
export const isDown = (m: Pick<PlanMould, "down_from" | "down_to">, day: string): boolean => m.down_from !== null && day >= m.down_from && (m.down_to === null || day <= m.down_to);

/** A casting table's label: "T301" when its moulds carry D365 names (T301A, T301B), else the plain number. */
export const tableLabel = (n: number, moulds: readonly Pick<PlanMould, "name" | "table_no">[]): string =>
  (moulds.some((m) => m.table_no === n && new RegExp(`^T0*${n}[A-Z]*$`, "i").test(m.name.trim())) ? `T${n}` : String(n));

// A mould named as D365 names it (T301A) shows that name; a numbered sample table shows its number and slot (14B).
export const mouldLabel = (m: Pick<PlanMould, "name" | "table_no" | "slot">): string =>
  (m.table_no !== null && m.name.trim().toUpperCase() !== `T${m.table_no}${m.slot ?? ""}`.toUpperCase() ? `${m.table_no}${m.slot ?? ""}` : m.name);

export type OnBoard = Pick<PlanEntry, "id" | "mould_id" | "plan_date" | "slot_no" | "length_m" | "thickness_mm" | "strands">;
export const LINE_LENGTH_M = 125;
const EPS = 1e-6;

export type LineState = { used: number; length: number; left: number; thickness_mm: number | null; strands: number | null; count: number };
/** What a hollow-core line already holds on one day. */
export function lineState(m: Pick<PlanMould, "id" | "length_m">, day: string, entries: readonly OnBoard[], exceptId: string | null = null): LineState {
  const on = entries.filter((e) => e.mould_id === m.id && e.plan_date === day && e.id !== exceptId);
  const used = Math.round(on.reduce((s, e) => s + (e.length_m ?? 0), 0) * 1000) / 1000, length = m.length_m ?? LINE_LENGTH_M;
  return { used, length, left: Math.max(0, Math.round((length - used) * 1000) / 1000), thickness_mm: on[0]?.thickness_mm ?? null, strands: on[0]?.strands ?? null, count: on.length };
}

/** The lowest free casting of the day on a precast mould, or null when the day is full. */
export function freeSlot(m: Pick<PlanMould, "id" | "casts_per_day">, day: string, entries: readonly OnBoard[], exceptId: string | null = null): number | null {
  const on = entries.filter((e) => e.mould_id === m.id && e.plan_date === day && e.id !== exceptId);
  if (on.length >= m.casts_per_day) return null;
  const used = new Set(on.map((e) => e.slot_no));
  for (let n = 1; n <= m.casts_per_day; n++) if (!used.has(n)) return n;
  return null;
}

export type PlaceInput = {
  element: Pick<PlanItem, "sku" | "type_code" | "lock" | "remaining" | "board" | "shape">;
  mould: PlanMould;
  day: string;
  today: string;
  settings: Pick<PlanSettings, "workingDays" | "closedDays">;
  /** What is already on the board (any day is fine; only this mould and day count). */
  entries: readonly OnBoard[];
  /** The id of a piece that moves: it leaves its old place and needs no free piece of the item. */
  movingId?: string | null;
};

const strandText = (n: number | null) => (n === null ? "no strand pattern" : `${n} strands`);

/** Null = it fits; otherwise the one reason, in words. */
export function placementProblem(p: PlaceInput): string | null {
  const { element: e, mould: m, day } = p, name = mouldLabel(m);
  if (e.lock) return `${e.sku} waits for an approved drawing`;
  if (day <= p.today) return "That day has passed or is running. Pick a later day.";
  if (!isWorkday(day, p.settings)) return `The plant does not work on ${day}`;
  if (!m.active) return `${name} is switched off`;
  if (isDown(m, day)) return `${name} is down on ${day}`;
  if (m.board !== e.board) return e.board === "hollow_core" ? `${e.sku} is hollow core and needs a line` : `${e.sku} is not hollow core and needs a mould`;
  if (!mouldTakes(m, e.type_code)) return `${name} takes ${m.accepts.join(", ")}; ${e.sku} is ${e.type_code ?? "not typed"}`;
  if (!p.movingId && e.remaining < 1) return `All pieces of ${e.sku} are planned`;
  if (m.board === "precast") {
    if (freeSlot(m, day, p.entries, p.movingId ?? null) !== null) return null;
    return m.casts_per_day === 1 ? "That place is taken: one casting per mould per day" : `${name} already has its ${m.casts_per_day} castings on ${day}`;
  }
  const s = e.shape, len = (s.width_mm ?? 0) / 1000;
  if (!s.width_mm || !s.thickness_mm) return `${e.sku} needs its length and thickness first`;
  const line = lineState(m, day, p.entries, p.movingId ?? null);
  if (line.count && (line.thickness_mm !== s.thickness_mm || line.strands !== s.strands)) return `This line is ${line.thickness_mm} mm with ${strandText(line.strands)}. ${e.sku} is ${s.thickness_mm} mm with ${strandText(s.strands)}.`;
  if (line.used + len > line.length + EPS) return `This line is full: ${line.length} m is the limit`;
  return null;
}

/** The lowest free piece numbers (1..pieces) of an item, `count` of them; fewer when not enough are free. */
export function freePieceNumbers(pieces: number, taken: Iterable<number>, count: number): number[] {
  const used = new Set(taken);
  const out: number[] = [];
  for (let n = 1; n <= pieces && out.length < count; n++) if (!used.has(n)) out.push(n);
  return out;
}

/** A released piece moves with a new date for its D365 order; a cast piece never moves. */
export function moveProblem(e: Pick<PlanEntry, "status" | "sku">): string | null {
  return e.status === "cast" ? `${e.sku} is cast and cannot move` : null;
}

// ── What a piece looks like ──────────────────────────────────────────────

export const EMPTY_SHAPE: PieceShape = { width_mm: null, height_mm: null, thickness_mm: null, openings: null, strands: null };

const numeric = (v: unknown): number | null => { const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN; return Number.isFinite(n) && n > 0 ? n : null; };
const attr = (attrs: Record<string, unknown>, re: RegExp): { mm: number } | null => {
  for (const [k, v] of Object.entries(attrs)) { const n = numeric(v); if (n && re.test(k)) return { mm: Math.round(/\(\s*mm\s*\)/i.test(k) ? n : /\(\s*cm\s*\)/i.test(k) ? n * 10 : n >= 50 ? n : n * 1000) }; }
  return null;
};

/** The size of one piece from its schedule columns (HEIGHT, WIDTH, THICK) and its stated length. On a hollow-core slab the length is what counts along the line. */
export function shapeOfAttrs(attrs: Record<string, unknown>, length_m: number | null, board: BoardKind): PieceShape {
  const h = attr(attrs, /^\s*height\b/i)?.mm ?? null, w = attr(attrs, /^\s*width\b/i)?.mm ?? null, t = attr(attrs, /^\s*(thick|thickness)\b/i)?.mm ?? null;
  const l = attr(attrs, /^\s*(length|span)\b/i)?.mm ?? (length_m && length_m > 0 ? Math.round(length_m * 1000) : null);
  if (board === "hollow_core") return { width_mm: l ?? (h && w ? Math.max(h, w) : h ?? w), height_mm: l ? w : h && w ? Math.min(h, w) : null, thickness_mm: t, openings: null, strands: null };
  return { width_mm: w ?? l, height_mm: h, thickness_mm: t, openings: null, strands: null };
}

/** The drawing's values under what was read or typed for the item: a value a person or the reader gave wins, field by field. */
export function mergeShape(base: PieceShape, over: Partial<PieceShape> | null, given: Partial<Record<DetailField, DetailSource>>): { shape: PieceShape; sources: Partial<Record<DetailField, DetailSource>> } {
  const shape: PieceShape = { ...base }, sources: Partial<Record<DetailField, DetailSource>> = {};
  for (const k of Object.keys(EMPTY_SHAPE) as (keyof PieceShape)[]) {
    if (over && over[k] !== null && over[k] !== undefined) { (shape as Record<string, unknown>)[k] = over[k]; sources[k] = given[k] ?? "user"; }
    else if (base[k] !== null) sources[k] = "drawing";
  }
  return { shape, sources };
}

/** Openings as they may be stored: whole millimetres, inside the panel, at most 24. Null = the input is not a list of rectangles. */
export function cleanOpenings(v: unknown, size: Pick<PieceShape, "width_mm" | "height_mm">): PieceShape["openings"] {
  if (!Array.isArray(v) || v.length > 24) return null;
  const out = [];
  for (const o of v as Record<string, unknown>[]) {
    const [x, y, w, h] = [o?.x, o?.y, o?.w, o?.h].map((n) => (typeof n === "number" && Number.isFinite(n) ? Math.round(n) : NaN));
    if (!(x >= 0 && y >= 0 && w > 0 && h > 0) || (size.width_mm && x + w > size.width_mm) || (size.height_mm && y + h > size.height_mm)) return null;
    out.push({ x, y, w, h });
  }
  return out;
}
