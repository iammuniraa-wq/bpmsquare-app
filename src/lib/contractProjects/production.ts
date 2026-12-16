import { isLateOrder, stageOf, STAGES, type VOrder } from "@/lib/productionVisualize/pure";

// The production orders of one project, as its Production tab shows them. PURE. D365 owns every figure; nothing is estimated here.

export type ProductionRow = VOrder & { stage: number | null; late: boolean; made: number | null; drawing: { id: string; no: string } | null };
export type ProductionSummary = { orders: number; pieces: number; made: number; late: number; stages: { label: string; count: number }[] };

const num = (n: number | null): number => (typeof n === "number" && Number.isFinite(n) ? n : 0);

/** Pieces reported as finished: what D365 says is left, taken from the quantity; everything once the order has ended. */
export function madeOf(o: Pick<VOrder, "qty" | "qty_remaining" | "status">): number | null {
  if (o.qty === null) return null;
  if ((stageOf(o.status) ?? 0) >= 5) return o.qty;
  return o.qty_remaining === null ? null : Math.max(0, o.qty - o.qty_remaining);
}

export function productionRows(orders: readonly VOrder[], drawingOf: ReadonlyMap<string, { id: string; no: string }>, today: string): ProductionRow[] {
  return orders.map((o) => ({ ...o, stage: stageOf(o.status), late: isLateOrder(o, today), made: madeOf(o), drawing: (o.item_ref && drawingOf.get(o.item_ref.toUpperCase())) || null }))
    .sort((a, b) => (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999") || a.order_ref.localeCompare(b.order_ref));
}

export function productionSummary(rows: readonly ProductionRow[]): ProductionSummary {
  return {
    orders: rows.length, pieces: rows.reduce((a, r) => a + num(r.qty), 0), made: rows.reduce((a, r) => a + num(r.made), 0), late: rows.filter((r) => r.late).length,
    stages: STAGES.map((label, i) => ({ label, count: rows.filter((r) => r.stage === i).length })),
  };
}
