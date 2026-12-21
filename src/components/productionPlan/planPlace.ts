import { freeSlot, moveProblem, placementProblem } from "@/lib/productionPlan/rules";
import type { PlanBoard, PlanEntry, PlanItem, PlanMould, Suggestion } from "@/lib/productionPlan/types";
import type { Pick as Held } from "./planStore";

// Pure helpers behind placing, so the drop highlight, the tap and the optimistic change all ask the same question.

export type PlaceCtx = {
  data: Pick2;
  itemById: ReadonlyMap<string, PlanItem>;
  mouldById: ReadonlyMap<string, PlanMould>;
  entryById: ReadonlyMap<string, PlanEntry>;
  suggestionsAt: ReadonlyMap<string, Suggestion[]>;
};
type Pick2 = Pick<PlanBoard, "entries" | "today" | "settings">;

const LETTER = { planned: "p", released: "r", cast: "c", repair: "x" } as const;
export const letterOf = (status: PlanEntry["status"]): string => LETTER[status];

/** The item with one piece shown in another state; planned and remaining follow. */
export function withPiece(i: PlanItem, pieceNo: number, letter: string): PlanItem {
  const a = i.states.padEnd(i.pieces, ".").split("");
  a[pieceNo - 1] = letter;
  const states = a.join("");
  const planned = states.replaceAll(".", "").length;
  return { ...i, states, planned, remaining: Math.max(0, i.pieces - planned) };
}

export const itemsWith = (items: readonly PlanItem[], next: PlanItem): PlanItem[] => items.map((i) => (i.id === next.id ? next : i));

/** Null = the held piece fits that mould and day; otherwise the one reason, in words. */
export function pickProblem(c: PlaceCtx, pick: Held, mouldId: string, day: string): string | null {
  const mould = c.mouldById.get(mouldId);
  if (!mould) return "That mould is not on the board";
  const entry = pick.kind === "entry" ? c.entryById.get(pick.entryId) : undefined;
  const item = c.itemById.get(pick.kind === "item" ? pick.itemId : entry?.element_item_id ?? "");
  if (!item) return "That piece is not on the board any more";
  if (entry) {
    const stuck = moveProblem(entry);
    if (stuck) return stuck;
    if (entry.mould_id === mouldId && entry.plan_date === day) return "It is already there";
  }
  const own = c.suggestionsAt.get(`${mouldId}|${day}`)?.length ?? 0;
  const there = c.data.entries.filter((e) => e.mould_id === mouldId && e.plan_date === day && e.id !== entry?.id).length;
  const problem = placementProblem({ element: entry ? { ...item, lock: null } : item, mould, day, today: c.data.today, settings: c.data.settings, entries: c.data.entries, movingId: entry?.id ?? null });
  if (problem) return problem;
  if (mould.board === "precast" && own > 0 && there + own >= mould.casts_per_day) return "That place is suggested for another piece. Accept or drop the suggestion first.";
  return null;
}

let seq = 0;
/** The piece as the screen shows it before the server has answered. */
export function draftEntry(item: PlanItem, mould: PlanMould, day: string, pieceNo: number, on: readonly PlanEntry[]): PlanEntry {
  return {
    id: `tmp-${++seq}`, project_id: item.project_id, element_item_id: item.id, piece_no: pieceNo, mould_id: mould.id, plan_date: day, hours: item.hours,
    volume_m3: item.volume_m3, steel_t: item.steel_t, status: "planned", erp_state: null, erp_order_ref: null, erp_error: null,
    slot_no: mould.board === "precast" ? freeSlot(mould, day, on) : null,
    length_m: mould.board === "hollow_core" ? (item.shape.width_mm ?? 0) / 1000 : null,
    thickness_mm: mould.board === "hollow_core" ? item.shape.thickness_mm : null, strands: mould.board === "hollow_core" ? item.shape.strands : null,
    cast_at: null, source: "user", sku: item.sku, drawing_no: item.drawing_no,
  };
}

export const firstFree = (i: Pick<PlanItem, "states" | "pieces">): number => {
  const n = i.states.padEnd(i.pieces, ".").indexOf(".");
  return n < 0 ? 0 : n + 1;
};

/** Index of the loaded week that holds the day, or -1. */
export const weekOf = (weeks: readonly (readonly string[])[], day: string): number => weeks.findIndex((w) => w.includes(day));
