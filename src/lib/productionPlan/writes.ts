import { cleanOpenings, freePieceNumbers, freeSlot, isIsoDay, LINE_LENGTH_M, moveProblem, placementProblem, type OnBoard } from "./rules";
import type { BoardKind, DetailField, DetailSource, PieceShape, PlanEntry, PlanItem, PlanMould, PlanSettings, PlaceRequest } from "./types";

// The decisions behind the write routes, pure so each rule has a test: which places of a bulk request are taken, which moves go through, what an
// item's planning details may become, and what casting does to a piece. The routes read the rows, call these, and write what they answer.

export const MAX_PLACES = 500;
export const SOURCES = ["user", "suggested", "excel"] as const;
export type PlaceSource = (typeof SOURCES)[number];
export const isSource = (v: unknown): v is PlaceSource => typeof v === "string" && (SOURCES as readonly string[]).includes(v);

// ── Placing ──────────────────────────────────────────────────────────────

/** A row ready to insert: the piece, its place, and what a hollow-core line checks, copied from the item's shape. */
export type PlaceRow = {
  index: number; item: PlanItem; mould: PlanMould; day: string; piece_no: number; slot_no: number | null;
  length_m: number | null; thickness_mm: number | null; strands: number | null;
};
export type Refusal = { index: number; sku: string; why: string };

export type BulkInput = {
  places: readonly PlaceRequest[];
  items: ReadonlyMap<string, PlanItem>;
  moulds: ReadonlyMap<string, PlanMould>;
  /** What is on the board on the moulds and days the places name. */
  onBoard: readonly OnBoard[];
  /** Piece numbers already planned, per item (any day). */
  usedPieces: ReadonlyMap<string, ReadonlySet<number>>;
  closedProjects: ReadonlySet<string>;
  today: string;
  settings: Pick<PlanSettings, "workingDays" | "closedDays">;
};

const SHAPE_COPY = (i: PlanItem, board: BoardKind) => (board === "hollow_core" ? { length_m: (i.shape.width_mm ?? 0) / 1000, thickness_mm: i.shape.thickness_mm, strands: i.shape.strands } : { length_m: null, thickness_mm: null, strands: null });

/**
 * Each place is checked in order against the board and the places taken before it in the same request. A refused place is named with its reason and
 * the rest still go through. Pure: nothing is stored here.
 */
export function decideBulk(b: BulkInput): { accepted: PlaceRow[]; refused: Refusal[] } {
  const accepted: PlaceRow[] = [], refused: Refusal[] = [];
  const board: OnBoard[] = [...b.onBoard];
  const used = new Map<string, Set<number>>();
  b.places.forEach((p, index) => {
    const item = b.items.get(p.element_item_id), mould = b.moulds.get(p.mould_id);
    const no = (why: string) => refused.push({ index, sku: item?.sku ?? "?", why });
    if (!item) return no("That element is not in this workspace");
    if (!mould) return no("That mould is not in this workspace");
    if (!isIsoDay(p.plan_date)) return no("Choose a day");
    if (b.closedProjects.has(item.project_id)) return no("The project is closed");
    const taken = used.get(item.id) ?? new Set(b.usedPieces.get(item.id) ?? []);
    used.set(item.id, taken);
    const live = { ...item, remaining: Math.max(0, item.pieces - taken.size) };
    const problem = placementProblem({ element: live, mould, day: p.plan_date, today: b.today, settings: b.settings, entries: board });
    if (problem) return no(problem);
    const [piece_no] = freePieceNumbers(item.pieces, taken, 1);
    if (piece_no === undefined) return no(`All pieces of ${item.sku} are planned`);
    const slot_no = mould.board === "precast" ? freeSlot(mould, p.plan_date, board) : null;
    const copy = SHAPE_COPY(item, mould.board);
    taken.add(piece_no);
    board.push({ id: `new:${index}`, mould_id: mould.id, plan_date: p.plan_date, slot_no, ...copy });
    accepted.push({ index, item, mould, day: p.plan_date, piece_no, slot_no, ...copy });
  });
  return { accepted, refused };
}

/** After an insert: the rows of a line on one day, oldest first, that went over its length or mixed patterns. These are the newest ones, to take back. */
export function lineOverflow(length: number, rows: readonly { id: string; length_m: number | null; thickness_mm: number | null; strands: number | null }[]): string[] {
  const out: string[] = [];
  let used = 0;
  const first = rows[0];
  for (const r of rows) {
    const len = r.length_m ?? 0;
    const mixed = r.thickness_mm !== first.thickness_mm || r.strands !== first.strands;
    if (mixed || used + len > length + 1e-6) out.push(r.id);
    else used += len;
  }
  return out;
}
export const lineLengthOf = (m: Pick<PlanMould, "length_m">): number => m.length_m ?? LINE_LENGTH_M;

/** After an insert on a precast mould: the rows of one day past the castings the mould takes (newest last). */
export function castingOverflow(castsPerDay: number, rows: readonly { id: string }[]): string[] {
  return rows.slice(castsPerDay).map((r) => r.id);
}

// ── Moving ───────────────────────────────────────────────────────────────

export type MoveRequest = { id: string; mould_id: string; plan_date: string };
export type MoveRow = { id: string; sku: string; from_mould_id: string; from_day: string; mould: PlanMould; day: string; slot_no: number | null };

export type MovesInput = {
  moves: readonly MoveRequest[];
  entries: ReadonlyMap<string, Pick<PlanEntry, "id" | "element_item_id" | "mould_id" | "plan_date" | "status" | "sku">>;
  items: ReadonlyMap<string, PlanItem>;
  moulds: ReadonlyMap<string, PlanMould>;
  /** Everything on the board on the moulds and days involved, the moving pieces too. */
  onBoard: readonly OnBoard[];
  today: string;
  settings: Pick<PlanSettings, "workingDays" | "closedDays">;
};

/** All or none: the pieces that move leave their places first, then each is placed in order. One that does not fit refuses the whole request. */
export function decideMoves(b: MovesInput): { ok: true; rows: MoveRow[] } | { ok: false; refused: Refusal[] } {
  const refused: Refusal[] = [];
  const moving = new Set(b.moves.map((m) => m.id));
  const board: OnBoard[] = b.onBoard.filter((e) => !moving.has(e.id));
  const rows: MoveRow[] = [];
  const seen = new Set<string>();
  b.moves.forEach((m, index) => {
    const e = b.entries.get(m.id);
    const no = (why: string) => refused.push({ index, sku: e?.sku ?? "?", why });
    if (!e) return no("That piece is not in this workspace");
    if (seen.has(m.id)) return no("That piece is named twice");
    seen.add(m.id);
    const stuck = moveProblem(e);
    if (stuck) return no(stuck);
    const item = b.items.get(e.element_item_id), mould = b.moulds.get(m.mould_id);
    if (!item) return no("That element is not in this workspace");
    if (!mould) return no("That mould is not in this workspace");
    if (!isIsoDay(m.plan_date)) return no("Choose a day");
    const problem = placementProblem({ element: item, mould, day: m.plan_date, today: b.today, settings: b.settings, entries: board, movingId: e.id });
    if (problem) return no(problem);
    const slot_no = mould.board === "precast" ? freeSlot(mould, m.plan_date, board) : null;
    const copy = SHAPE_COPY(item, mould.board);
    board.push({ id: e.id, mould_id: mould.id, plan_date: m.plan_date, slot_no, ...copy });
    rows.push({ id: e.id, sku: e.sku, from_mould_id: e.mould_id, from_day: e.plan_date, mould, day: m.plan_date, slot_no });
  });
  return refused.length ? { ok: false, refused } : { ok: true, rows };
}

// ── Casting ──────────────────────────────────────────────────────────────

export type CastInput = { status: PlanEntry["status"]; plan_date: string; released_at: string | null; sku: string };

/** Marks a piece cast, or takes the mark back. Only a planned or released piece whose day has come can be cast; un-casting returns it to where it was. */
export function castChange(e: CastInput, cast: boolean, today: string): { ok: true; status: PlanEntry["status"]; castNow: boolean } | { ok: false; error: string } {
  if (cast) {
    if (e.status === "cast") return { ok: false, error: `${e.sku} is already cast` };
    if (e.status !== "planned" && e.status !== "released") return { ok: false, error: `${e.sku} is in repair and cannot be marked cast` };
    if (e.plan_date > today) return { ok: false, error: "A piece can be marked cast on its day or after, not before" };
    return { ok: true, status: "cast", castNow: true };
  }
  if (e.status !== "cast") return { ok: false, error: `${e.sku} is not marked cast` };
  return { ok: true, status: e.released_at ? "released" : "planned", castNow: false };
}

// ── What an item may become ──────────────────────────────────────────────

export type DetailRow = { board: BoardKind | null; width_mm: number | null; height_mm: number | null; thickness_mm: number | null; openings: unknown; strands: number | null; side: string | null; group_key: string | null; sources: Partial<Record<DetailField, DetailSource>> };
export const EMPTY_DETAIL: DetailRow = { board: null, width_mm: null, height_mm: null, thickness_mm: null, openings: null, strands: null, side: null, group_key: null, sources: {} };

const RANGE: Record<"width_mm" | "height_mm" | "thickness_mm" | "strands", { min: number; max: number; label: string }> = {
  width_mm: { min: 1, max: 200_000, label: "Width" }, height_mm: { min: 1, max: 200_000, label: "Height" },
  thickness_mm: { min: 1, max: 5000, label: "Thickness" }, strands: { min: 0, max: 60, label: "Strands" },
};

export type ItemPatchResult = { ok: true; row: DetailRow; changes: { field: string; from: unknown; to: unknown }[] } | { ok: false; error: string };

/**
 * The planning details of an item after a request. An explicit list of fields; nothing else in the body is read. A number outside its range, openings
 * that do not fit the size, or an unknown board is refused with the reason. Null clears a field and where it came from; anything set is marked 'user'.
 * `effective` is the size the item has now (drawing values included), so openings are checked against the size the panel will have.
 */
export function patchItemDetails(body: Record<string, unknown>, current: DetailRow, effective: Pick<PieceShape, "width_mm" | "height_mm" | "openings">): ItemPatchResult {
  const row: DetailRow = { ...current, sources: { ...current.sources } };
  const changes: { field: string; from: unknown; to: unknown }[] = [];
  const set = <K extends keyof DetailRow>(k: K, v: DetailRow[K], label: string) => {
    if (JSON.stringify(row[k]) !== JSON.stringify(v)) changes.push({ field: label, from: row[k] ?? null, to: v ?? null });
    row[k] = v;
  };
  const mark = (f: DetailField, v: unknown) => { if (v === null) delete row.sources[f]; else row.sources[f] = "user"; };

  for (const f of ["width_mm", "height_mm", "thickness_mm", "strands"] as const) {
    if (!(f in body)) continue;
    const v = body[f], r = RANGE[f];
    if (v === null) { set(f, null, r.label); mark(f, null); continue; }
    if (typeof v !== "number" || !Number.isInteger(v) || v < r.min || v > r.max) return { ok: false, error: `${r.label} must be a whole number from ${r.min} to ${r.max}` };
    set(f, v, r.label); mark(f, v);
  }
  if ("side" in body) {
    const v = body.side;
    if (v === null || (typeof v === "string" && !v.trim())) { set("side", null, "Side"); mark("side", null); }
    else if (typeof v === "string" && v.trim().length <= 60) { set("side", v.trim(), "Side"); mark("side", v); }
    else return { ok: false, error: "A side name is up to 60 characters" };
  }
  if ("group_key" in body) {
    const v = body.group_key;
    if (v === null || (typeof v === "string" && !v.trim())) { set("group_key", null, "Group"); mark("group_key", null); }
    else if (typeof v === "string" && v.trim().length <= 80) { set("group_key", v.trim(), "Group"); mark("group_key", v); }
    else return { ok: false, error: "A group name is up to 80 characters" };
  }
  if ("board" in body) {
    const v = body.board;
    if (v !== null && v !== "precast" && v !== "hollow_core") return { ok: false, error: "The board is precast or hollow core" };
    set("board", v as BoardKind | null, "Board"); mark("board", v);
  }

  const size = { width_mm: row.width_mm ?? effective.width_mm, height_mm: row.height_mm ?? effective.height_mm };
  if ("openings" in body) {
    const v = body.openings;
    if (v === null) { set("openings", null, "Openings"); mark("openings", null); }
    else {
      const clean = cleanOpenings(v, size);
      if (clean === null) return { ok: false, error: "Openings must be at most 24 rectangles that lie inside the panel" };
      set("openings", clean, "Openings"); mark("openings", clean);
    }
  } else if (("width_mm" in body || "height_mm" in body) && row.openings === null && effective.openings && effective.openings.length) {
    if (cleanOpenings(effective.openings, size) === null) return { ok: false, error: "The openings no longer fit the new size. Change them too" };
  } else if (("width_mm" in body || "height_mm" in body) && Array.isArray(row.openings) && cleanOpenings(row.openings, size) === null) {
    return { ok: false, error: "The openings no longer fit the new size. Change them too" };
  }
  return { ok: true, row, changes };
}

export const detailColumns = (row: DetailRow) => ({ board: row.board, width_mm: row.width_mm, height_mm: row.height_mm, thickness_mm: row.thickness_mm, openings: row.openings, strands: row.strands, side: row.side, group_key: row.group_key, sources: row.sources });
