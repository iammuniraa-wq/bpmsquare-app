// What a goods receipt proposes for one purchase order line (design section 6). Pure, so the unit and cost rules are tested.

import type { UomRow } from "./uom";

export type PoLine = {
  id: string; description: string; uom: string | null; qty_ordered: number; rate: number; amount: number; product_id: string | null;
};

export type ProposedLine = {
  purchase_order_line_id: string; product_id: string | null; description: string; uom: string; qty_expected: number; qty: number;
  qty_base: number; unit_cost: number | null;
};

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Base units in one of the order line's unit. An unknown unit counts as the base unit and is reported. */
export function poUnitFactor(poUom: string | null, baseUom: string | null, uoms: UomRow[]): { factor: number; known: boolean } {
  const base = (baseUom ?? "").trim() || "Nos";
  const unit = (poUom ?? "").trim();
  if (!unit || same(unit, base)) return { factor: 1, known: true };
  const found = uoms.find((u) => same(u.uom, unit));
  return found ? { factor: Number(found.factor), known: true } : { factor: 1, known: false };
}

const round = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d;

export function baseQtyOf(qty: number, factor: number): number {
  return round(qty * factor, 4);
}

/** The cost of one base unit: the line amount after its discount, spread over what was ordered. */
export function baseUnitCost(line: Pick<PoLine, "qty_ordered" | "rate" | "amount">, factor: number): number | null {
  const ordered = Number(line.qty_ordered);
  const perUnit = ordered > 0 && Number(line.amount) > 0 ? Number(line.amount) / ordered : Number(line.rate);
  return perUnit > 0 && factor > 0 ? round(perUnit / factor, 6) : null;
}

/** Null when nothing of the line is still open. */
export function proposeLine(line: PoLine, received: number, baseUom: string | null, uoms: UomRow[]): ProposedLine | null {
  const open = round(Number(line.qty_ordered) - received, 4);
  if (open <= 0) return null;
  const { factor } = poUnitFactor(line.uom, baseUom, uoms);
  return {
    purchase_order_line_id: line.id, product_id: line.product_id, description: line.description, uom: (line.uom ?? baseUom ?? "Nos") || "Nos",
    qty_expected: open, qty: open, qty_base: line.product_id ? baseQtyOf(open, factor) : 0, unit_cost: line.product_id ? baseUnitCost(line, factor) : null,
  };
}
