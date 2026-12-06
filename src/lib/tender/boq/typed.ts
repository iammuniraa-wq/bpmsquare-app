// A tender line typed by hand has a deal line but no BOQ row, and the BOQ row is the thing an estimate links to and prices. Costing
// counted the deal line as a row all the same, so the Costing tab said 5 while the BOQ and "Add rows" saw 4. Adopting gives every
// such line its BOQ row, once, so a typed line is priced the same way as a line read from the client's file.

export const TYPED_SOURCE_NAME = "Typed lines";
export const TYPED_KEY_PREFIX = "typed:";

export type TypedDealLine = { id: string; sl_no: string | null; description: string; uom: string | null; qty: number | string; is_selected?: boolean | null; break_of?: string | null };
export type TypedBoqRow = { line_id: string | null; row_no: number; removed_in_revision?: boolean };
export type TypedAdoption = { line_id: string; item_key: string; item_no: string | null; row_no: number; file_description: string; file_uom: string | null; file_qty: number };

/** Rows made from typed lines are not part of any client file, so a revised upload must neither update nor remove them. */
export const isTypedKey = (key: string): boolean => key.startsWith(TYPED_KEY_PREFIX);

/** The deal lines that have no BOQ row, in the order they sit on the deal, numbered after the rows already there. */
export function planTypedAdoption(rows: readonly TypedBoqRow[], lines: readonly TypedDealLine[]): TypedAdoption[] {
  const claimed = new Set(rows.filter((r) => r.line_id).map((r) => r.line_id!));
  let next = rows.reduce((m, r) => Math.max(m, r.row_no), 0);
  const out: TypedAdoption[] = [];
  for (const l of lines) {
    if (l.is_selected === false || l.break_of || claimed.has(l.id)) continue;
    const qty = Number(l.qty);
    out.push({
      line_id: l.id, item_key: `${TYPED_KEY_PREFIX}${l.id}`, item_no: l.sl_no?.trim() || null, row_no: ++next,
      file_description: l.description, file_uom: l.uom ?? null, file_qty: Number.isFinite(qty) ? qty : 0,
    });
  }
  return out;
}
