export type UomRow = { uom: string; factor: number };

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** A quantity as entered -> the item's base unit, 4 decimals. A blank unit means the base unit. */
export function toBaseQty(qty: number, uom: string | null | undefined, baseUom: string | null | undefined, uoms: UomRow[]): { ok: true; qtyBase: number; uom: string } | { ok: false; error: string } {
  if (!Number.isFinite(qty) || qty <= 0) return { ok: false, error: "Quantity must be above zero" };
  const base = (baseUom ?? "").trim() || "Nos";
  const unit = (uom ?? "").trim() || base;
  const factor = same(unit, base) ? 1 : uoms.find((u) => same(u.uom, unit))?.factor;
  if (!factor) return { ok: false, error: `Unit "${unit}" is not set up for this item` };
  const qtyBase = Math.round(qty * factor * 10000) / 10000;
  if (qtyBase <= 0) return { ok: false, error: "Quantity is too small in the base unit" };
  return { ok: true, qtyBase, uom: unit };
}
