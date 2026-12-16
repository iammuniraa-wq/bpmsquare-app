import { marginPct, marginSummary, netUnit } from "@/lib/sales/lineMargin";

// What each BOQ line was quoted at: price, cost and margin, read from the awarded quote's own lines (nothing is copied or kept twice). PURE.
// Internal figures: the caller decides who may see them before any of this is sent to the browser. A line without a cost says so, never 0 or 100 %.

export type CostSource = { kind: "estimate" | "rfq"; ref: string; href: string | null };
export type FlowLineCost = { price: number; cost: number | null; pct: number | null; source: CostSource | null };
export type FlowCosting = {
  currency: string | null;
  lines: Record<string, FlowLineCost>;
  /** Every charged line's price; the cost and the margin are of the lines that carry a cost, and `uncosted` says how many do not. */
  total: { price: number; cost: number; margin: number; pct: number | null; uncosted: number };
};

export type QuoteCostRow = Record<string, unknown> & { id: unknown };

const num = (v: unknown): number => { const n = typeof v === "number" ? v : parseFloat(String(v ?? "")); return Number.isFinite(n) ? n : 0; };
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Null when no line of the quote carries a cost: then there is nothing to show. */
export function flowCosting(rows: readonly QuoteCostRow[], opts: { currency: string | null; sources: ReadonlyMap<string, CostSource> }): FlowCosting | null {
  const lines: Record<string, FlowLineCost> = {};
  for (const r of rows) {
    const id = String(r.id), qty = num(r.qty), known = r.unit_cost !== null && r.unit_cost !== undefined;
    lines[id] = {
      price: round2(r.amount === null || r.amount === undefined ? qty * netUnit(r.rate, r.discount_pct) : num(r.amount)),
      cost: known ? round2(qty * num(r.unit_cost)) : null,
      pct: marginPct(r.unit_cost, r.rate, r.discount_pct),
      source: opts.sources.get(id) ?? null,
    };
  }
  const sum = marginSummary(rows.map((r) => ({ ...r, id: String(r.id), amount: num(r.amount) })) as unknown as Parameters<typeof marginSummary>[0]);
  if (sum.costed === 0) return null;
  const price = rows.filter((r) => r.is_selected !== false && !r.break_of).reduce((t, r) => t + lines[String(r.id)].price, 0);
  return { currency: opts.currency, lines, total: { price: round2(price), cost: round2(sum.cost), margin: round2(sum.margin), pct: sum.pct, uncosted: sum.uncosted } };
}
