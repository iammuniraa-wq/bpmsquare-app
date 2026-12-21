import { addDays, isIsoDay } from "./rules";
import { norm, parseDay } from "./ask";
import type { PlanItem } from "./types";

// A person's own Excel or CSV list of what to cast: element codes, how many, and often a mould and a day. Pure: the grid (values only, read by the route)
// goes in, rows that say which item each one is come out. Nothing is stored and nothing is planned here; the screen turns the rows into suggestions.
// A client's file is untrusted: every cell is read as a value, never as a formula, and a cell that is not what it should be becomes a note on its row.

export const LIST_LIMITS = { maxBytes: 5 * 1024 * 1024, maxRows: 5000, headerSearchRows: 30, maxQty: 100_000 } as const;

export type ListItem = Pick<PlanItem, "id" | "sku" | "lock" | "lock_why">;
export type ListRow = { row: number; sku: string; qty: number; mould: string | null; date: string | null; item_id: string | null; note: string | null };
export type ListResult =
  | { ok: true; rows: ListRow[]; matched: number; unmatched: number; columns: Record<Field, string | null> }
  | { ok: false; error: string };

type Field = "code" | "qty" | "mould" | "date";

const NAMES: Record<Field, { exact: string[]; contains: string[] }> = {
  code: { exact: ["item", "itemcode", "itemno", "itemnumber", "element", "elementcode", "elementno", "elementnumber", "elementmark", "elementid", "panel", "panelno", "panelcode", "panelmark", "code", "mark", "sku", "part", "partno", "drawingmark"], contains: ["elementcode", "itemcode", "panelcode", "elementno", "panelno", "mark"] },
  qty: { exact: ["qty", "quantity", "pcs", "pieces", "nos", "noofpcs", "noofpieces", "numberofpieces", "count", "qtypcs", "piecesqty"], contains: ["quantity", "qty", "pcs", "pieces"] },
  mould: { exact: ["mould", "mold", "moulds", "table", "tableno", "slot", "line", "bay", "bed", "castingtable", "mouldno", "castingbed", "castingline"], contains: ["mould", "mold", "table", "castingline"] },
  date: { exact: ["date", "day", "castingdate", "castdate", "plandate", "planneddate", "productiondate", "casting", "castingday", "planday", "dateofcasting"], contains: ["castingdate", "plandate", "planneddate", "castdate", "date"] },
};
const ORDER: Field[] = ["code", "qty", "date", "mould"];

const text = (v: unknown): string => {
  if (typeof v === "string") return v.replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim();
  if (typeof v === "number" && Number.isFinite(v)) return Number.isInteger(v) ? String(v) : String(Math.round(v * 1e6) / 1e6);
  return "";
};

/** Column positions of a candidate header row. The same column is never given to two fields. */
function mapHeader(cells: readonly unknown[]): Partial<Record<Field, number>> {
  const heads = cells.map((c) => (typeof c === "string" ? norm(c) : ""));
  const used = new Set<number>(), out: Partial<Record<Field, number>> = {};
  for (const f of ORDER) {
    let at = heads.findIndex((h, i) => h && !used.has(i) && NAMES[f].exact.includes(h));
    if (at < 0) at = heads.findIndex((h, i) => h && !used.has(i) && h.length <= 40 && NAMES[f].contains.some((k) => h.includes(k)));
    if (at >= 0) { out[f] = at; used.add(at); }
  }
  return out;
}

/** The first row, in the first 30, that names the code column and the most other columns. */
export function findListHeader(grid: readonly (readonly unknown[])[]): { row: number; cols: Partial<Record<Field, number>> } | null {
  let best: { row: number; cols: Partial<Record<Field, number>>; n: number } | null = null;
  for (let r = 0; r < Math.min(grid.length, LIST_LIMITS.headerSearchRows); r++) {
    const cols = mapHeader(grid[r] ?? []);
    if (cols.code === undefined) continue;
    const n = Object.keys(cols).length;
    if (!best || n > best.n) best = { row: r, cols, n };
  }
  return best ? { row: best.row, cols: best.cols } : null;
}

/** "3", 3, "3 pcs", "1/5" (piece 1 of 5 is one piece). Missing = 1. Null = not a quantity. */
export function readQty(v: unknown): { qty: number | null; note?: string } {
  if (v === null || v === undefined || (typeof v === "string" && !v.trim())) return { qty: 1 };
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return { qty: null, note: "Quantity is not a number" };
    const r = Math.round(v);
    if (Math.abs(v - r) > 0.001) return { qty: null, note: "Quantity is not a whole number" };
    return bounded(r);
  }
  if (typeof v !== "string") return { qty: null, note: "Quantity is not a number" };
  const t = v.trim().toLowerCase();
  const of = /^(\d{1,6})\s*(?:\/|of)\s*(\d{1,6})$/.exec(t);
  if (of) return Number(of[1]) >= 1 && Number(of[1]) <= Number(of[2]) ? { qty: 1 } : { qty: null, note: "Piece number is not inside the total" };
  const m = /^(\d{1,7})(?:[.,]0+)?\s*(?:pcs?\.?|pieces?|nos?\.?|no|x|ea|each|units?)?$/.exec(t);
  if (!m) return { qty: null, note: "Quantity is not a number" };
  return bounded(Number(m[1]));
}
const bounded = (n: number): { qty: number | null; note?: string } => (n < 1 ? { qty: null, note: "Quantity must be at least 1" } : n > LIST_LIMITS.maxQty ? { qty: null, note: "Quantity is too large" } : { qty: n });

/** An Excel date (a serial number, a date already turned into text, dd/mm/yyyy, 24 Dec 2026). Null when the cell is empty or is not a day. A bare weekday is not read. */
export function readListDate(v: unknown, today: string): { day: string | null; bad: boolean } {
  if (v === null || v === undefined) return { day: null, bad: false };
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return { day: null, bad: true };
    if (v >= 25569 && v <= 73050) { const d = addDays("1970-01-01", Math.floor(v) - 25569); return { day: d, bad: false }; }
    return { day: null, bad: true };
  }
  if (typeof v !== "string") return { day: null, bad: true };
  const t = v.trim();
  if (!t) return { day: null, bad: false };
  if (isIsoDay(t.slice(0, 10)) && /^\d{4}-\d{2}-\d{2}(?:[T\s].*)?$/.test(t)) return { day: t.slice(0, 10), bad: false };
  if (/^\d{5}(?:\.\d+)?$/.test(t)) return readListDate(Number(t), today);
  if (!/\d/.test(t)) return { day: null, bad: true };
  const d = parseDay(t, today);
  return { day: d, bad: d === null };
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

export function parseList(grid: readonly (readonly unknown[])[], items: readonly ListItem[], today: string): ListResult {
  const head = findListHeader(grid);
  if (!head) return { ok: false, error: "I could not find a column for the element code. Name it Item, Element, Panel, Code or Mark in the first rows." };
  const body = grid.slice(head.row + 1);
  const filled = body.filter((r) => r.some((c) => text(c) !== ""));
  if (filled.length === 0) return { ok: false, error: "The list has a header but no rows under it." };
  if (filled.length > LIST_LIMITS.maxRows) return { ok: false, error: `The list has ${filled.length.toLocaleString("en")} rows. Up to ${LIST_LIMITS.maxRows.toLocaleString("en")} are read at a time.` };

  const by = new Map<string, ListItem[]>();
  for (const i of items) { const k = norm(i.sku); if (k) by.set(k, [...(by.get(k) ?? []), i]); }
  const c = head.cols, name = (i: number | undefined) => (i === undefined ? null : text(grid[head.row][i]) || null);

  const rows: ListRow[] = [];
  body.forEach((cells, k) => {
    if (!cells.some((x) => text(x) !== "")) return;
    const row = head.row + k + 2;
    const sku = text(cells[c.code!]).slice(0, 120);
    const mouldText = c.mould === undefined ? "" : text(cells[c.mould]).slice(0, 60);
    const q = readQty(c.qty === undefined ? null : cells[c.qty]);
    const d = c.date === undefined ? { day: null, bad: false } : readListDate(cells[c.date], today);
    const make = (item_id: string | null, note: string | null): ListRow => ({ row, sku, qty: q.qty ?? 0, mould: mouldText || null, date: d.day, item_id, note });
    if (!sku) return void rows.push(make(null, "No element code on this row"));
    const hit = by.get(norm(sku)) ?? [];
    if (hit.length === 0) return void rows.push(make(null, `No item with the code ${sku}`));
    if (hit.length > 1) return void rows.push(make(null, `More than one item looks like ${sku}: ${hit.slice(0, 3).map((h) => h.sku).join(", ")}`));
    const i = hit[0];
    if (i.lock) return void rows.push(make(null, i.lock_why ? `${i.sku}: ${i.lock_why}` : `${i.sku} waits for an approved drawing`));
    if (q.qty === null) return void rows.push(make(null, q.note ?? "Quantity is not a number"));
    rows.push(make(i.id, d.bad ? "The day was not understood, so no day is used" : null));
  });
  const matched = rows.filter((r) => r.item_id).length;
  return { ok: true, rows, matched, unmatched: rows.length - matched, columns: { code: name(c.code), qty: name(c.qty), mould: name(c.mould), date: name(c.date) } };
}

/** The example file the dialog offers, as CSV. */
export const LIST_EXAMPLE_CSV = "Item,Qty,Mould,Date\nIPL-1001,2,14A,2026-12-27\nIPL-1002,1/5,,\n";

export const listSummary = (r: Extract<ListResult, { ok: true }>): string =>
  `${plural(r.matched, "row")} matched${r.unmatched ? `, ${plural(r.unmatched, "row")} to check` : ""}.`;
