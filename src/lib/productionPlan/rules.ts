import type { PlanEntry, PlanItem, PlanMould } from "./types";

// The placement rules of the plant board, pure so the screen, the routes and the tests share one answer. A piece goes on a mould when the
// drawing behind it is approved, the mould takes its type and the day still has the hours. Messages are plain words for the planner.

export const FALLBACK_HOURS = 1;
export const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

// ── Days ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

const MS_DAY = 86_400_000;
const utc = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export const isIsoDay = (v: unknown): v is string => typeof v === "string" && ISO_DAY.test(v) && iso(utc(v)) === v;
export const addDays = (day: string, n: number): string => iso(utc(day) + n * MS_DAY);
export const weekdayOf = (day: string): number => new Date(utc(day)).getUTCDay();

/** The Sunday on or before `day`: the first day of the calendar week the board shows. */
export const weekStartOf = (day: string): string => addDays(day, -weekdayOf(day));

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
  if (input.revisionStatus !== "released") return { lock: "Drawing not released", why: "The drawing revision this item was made from is no longer the released one. Create the items again from the new revision." };
  if (input.approval === "pending") return { lock: "Drawing not approved", why: "An approval was asked for this drawing and has not been answered yet." };
  if (input.approval === "rejected") return { lock: "Drawing not approved", why: "The approval of this drawing was rejected. Make a new revision first." };
  return null;
}

// ── Placement ───────────────────────────────────────────────────────────────────────────────────────────────────────

export const mouldTakes = (m: Pick<PlanMould, "accepts">, typeCode: string | null): boolean =>
  m.accepts.length === 0 || (typeCode !== null && m.accepts.some((a) => a.toLowerCase() === typeCode.toLowerCase()));

export function usedHours(entries: readonly Pick<PlanEntry, "id" | "mould_id" | "plan_date" | "hours">[], mouldId: string, day: string, exceptIds: readonly string[] = []): number {
  return round2(entries.filter((e) => e.mould_id === mouldId && e.plan_date === day && !exceptIds.includes(e.id)).reduce((s, e) => s + e.hours, 0));
}

export const roomLeft = (m: Pick<PlanMould, "capacity_hours">, used: number): number => round2(Math.max(0, m.capacity_hours - used));

/** How many pieces of `hours` each still fit on a mould that has `room` hours left. */
export const piecesThatFit = (room: number, hours: number): number => (hours <= 0 ? Number.MAX_SAFE_INTEGER : Math.floor((room + 1e-9) / hours));

export type PlaceInput = {
  element: Pick<PlanItem, "sku" | "type_code" | "lock" | "remaining"> & { hours: number };
  mould: PlanMould;
  day: string;
  /** What is already on the board (any week is fine; only this mould and day count). */
  entries: readonly Pick<PlanEntry, "id" | "mould_id" | "plan_date" | "hours">[];
  /** Pieces to put there. */
  count: number;
  /** A piece that moves: it leaves its old place, so its hours do not count twice, and it needs no free piece of the item. */
  moving?: Pick<PlanEntry, "id" | "mould_id" | "plan_date"> | null;
};

/** Null = it fits; otherwise the one reason, in words. */
export function placementProblem(p: PlaceInput): string | null {
  const { element: e, mould: m } = p;
  if (e.lock) return `${e.sku} waits for an approved drawing`;
  if (!m.active) return `${m.name} is switched off`;
  if (!mouldTakes(m, e.type_code)) {
    const takes = m.accepts.join(", ");
    return `${m.name} takes ${takes}; ${e.sku} is ${e.type_code ?? "not typed"}`;
  }
  if (!p.moving && e.remaining < p.count) return e.remaining === 0 ? `All pieces of ${e.sku} are planned` : `Only ${e.remaining} piece${e.remaining === 1 ? "" : "s"} of ${e.sku} left to plan`;
  const room = roomLeft(m, usedHours(p.entries, m.id, p.day, p.moving ? [p.moving.id] : []));
  const need = round2(e.hours * p.count);
  if (need > room) {
    const day = p.day;
    return room <= 0 ? `${m.name} is full on ${day}` : `${m.name} has ${room} h left on ${day}; ${p.count > 1 ? `${p.count} pieces of ${e.sku} need` : `${e.sku} needs`} ${need} h`;
  }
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
