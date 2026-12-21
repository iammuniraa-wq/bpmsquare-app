import { isIsoDay, LINE_LENGTH_M } from "./rules";
import type { BoardKind, PlanMould } from "./types";

// The fields of a mould a request may set, cleaned. An explicit list: nothing else in the body is ever read (bpmsquarecore §3b).

export type MouldFields = {
  name?: string; kind?: string; accepts?: string[]; capacity_hours?: number; erp_id?: string | null; erp_bay?: string | null; sort_order?: number; active?: boolean;
  board?: BoardKind; table_no?: number | null; slot?: string | null; bay?: string | null; casts_per_day?: number; length_m?: number | null;
  down_from?: string | null; down_to?: string | null; down_note?: string | null;
};

const KIND_SUGGESTIONS = ["Casting table", "Hollow-core line", "Tilt table", "Bay"] as const;
export { KIND_SUGGESTIONS };
export const DEFAULT_KIND: Record<BoardKind, string> = { precast: "Casting table", hollow_core: "Hollow-core line" };

/** `accepts` typed as "IPL, spl ,PP" or sent as a list: trimmed, upper-cased, no repeats. */
export function parseAccepts(v: unknown): string[] {
  const list = Array.isArray(v) ? v.map(String) : typeof v === "string" ? v.split(/[,;\n]/) : [];
  return [...new Set(list.map((x) => x.trim().toUpperCase()).filter((x) => x && x.length <= 30))].slice(0, 40);
}

const text = (v: unknown, max: number): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);

/**
 * A mould from a request. On create a name is needed; the kind and board default (a casting table on the precast board). On update only the fields sent
 * are read, and the days a mould is down are checked against the ones it already has (`current`).
 */
export function mouldFields(body: Record<string, unknown>, create: boolean, current?: Pick<PlanMould, "down_from" | "down_to" | "board" | "length_m">): { ok: true; value: MouldFields } | { ok: false; error: string } {
  const out: MouldFields = {};
  if ("name" in body || create) {
    const name = typeof body.name === "string" ? body.name.trim().slice(0, 80) : "";
    if (!name) return { ok: false, error: "A mould needs a name" };
    out.name = name;
  }
  let board: BoardKind = current?.board ?? "precast";
  if ("board" in body || create) {
    const b = body.board === undefined && create ? "precast" : body.board;
    if (b !== "precast" && b !== "hollow_core") return { ok: false, error: "The board is precast or hollow core" };
    out.board = b; board = b;
  }
  if ("kind" in body || create) {
    const kind = typeof body.kind === "string" && body.kind.trim() ? body.kind.trim().slice(0, 60) : create ? DEFAULT_KIND[board] : "";
    if (!kind) return { ok: false, error: "Say what kind of mould it is" };
    out.kind = kind;
  }
  if ("accepts" in body) out.accepts = parseAccepts(body.accepts);
  if ("capacity_hours" in body) {
    const h = Number(body.capacity_hours);
    if (!Number.isFinite(h) || h <= 0 || h > 48) return { ok: false, error: "Hours per day must be between 0 and 48" };
    out.capacity_hours = Math.round(h * 100) / 100;
  }
  if ("erp_id" in body) out.erp_id = text(body.erp_id, 60);
  if ("erp_bay" in body) out.erp_bay = text(body.erp_bay, 60);
  if ("sort_order" in body) {
    const n = Number(body.sort_order);
    if (!Number.isInteger(n) || n < 0 || n > 10_000) return { ok: false, error: "Order must be a whole number" };
    out.sort_order = n;
  }
  if ("active" in body) out.active = body.active === true;
  if ("table_no" in body) {
    if (body.table_no === null) out.table_no = null;
    else if (typeof body.table_no === "number" && Number.isInteger(body.table_no) && body.table_no >= 1 && body.table_no <= 9999) out.table_no = body.table_no;
    else return { ok: false, error: "The table number is a whole number from 1 to 9999" };
  }
  if ("slot" in body) {
    if (body.slot === null || body.slot === "") out.slot = null;
    else if (typeof body.slot === "string" && body.slot.trim().length >= 1 && body.slot.trim().length <= 4) out.slot = body.slot.trim();
    else return { ok: false, error: "The mould letter is up to 4 characters" };
  }
  if ("bay" in body) {
    if (body.bay === null || body.bay === "") out.bay = null;
    else if (typeof body.bay === "string" && body.bay.trim().length <= 40) out.bay = body.bay.trim();
    else return { ok: false, error: "The bay name is up to 40 characters" };
  }
  if ("casts_per_day" in body) {
    if (typeof body.casts_per_day !== "number" || !Number.isInteger(body.casts_per_day) || body.casts_per_day < 1 || body.casts_per_day > 20) return { ok: false, error: "Castings per day is a whole number from 1 to 20" };
    out.casts_per_day = body.casts_per_day;
  }
  if ("length_m" in body) {
    if (body.length_m === null) out.length_m = null;
    else if (typeof body.length_m === "number" && Number.isFinite(body.length_m) && body.length_m > 0 && body.length_m <= 1000) out.length_m = Math.round(body.length_m * 100) / 100;
    else return { ok: false, error: "The line length is between 0 and 1000 metres" };
  } else if (create && board === "hollow_core") out.length_m = LINE_LENGTH_M;

  const dayField = (k: "down_from" | "down_to"): string | null | undefined => (k in body ? (body[k] === null || body[k] === "" ? null : isIsoDay(body[k]) ? (body[k] as string) : undefined) : undefined);
  const from = dayField("down_from"), to = dayField("down_to");
  if ("down_from" in body && from === undefined) return { ok: false, error: "Down from is a date" };
  if ("down_to" in body && to === undefined) return { ok: false, error: "Down until is a date" };
  if (from !== undefined) out.down_from = from;
  if (to !== undefined) out.down_to = to;
  const clears = from === null && !("down_to" in body);
  const nextFrom = from !== undefined ? from : current?.down_from ?? null, nextTo = clears ? null : to !== undefined ? to : current?.down_to ?? null;
  if (nextTo !== null && nextFrom === null) return { ok: false, error: "Say the first day the mould is down" };
  if (nextTo !== null && nextFrom !== null && nextTo < nextFrom) return { ok: false, error: "The last day cannot come before the first" };
  if (clears) { out.down_to = null; out.down_note = null; }
  if ("down_note" in body) {
    if (body.down_note === null || body.down_note === "") out.down_note = null;
    else if (typeof body.down_note === "string" && body.down_note.trim().length <= 200) out.down_note = body.down_note.trim();
    else return { ok: false, error: "The note is up to 200 characters" };
  }
  return { ok: true, value: out };
}
