// Cost and margin on a document line (0278). PURE, shared by the line editor, the deal header and the tests.
// Margin is on the selling price after the line discount: (net unit - cost) / net unit. Typing a margin sets the rate so that the
// net unit gives that margin; the discount stays what the rep typed. A line without a cost has no margin (never 100 %).
import { selectedLines, type SelectableLine } from "./lineTotals";

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : parseFloat(String(v));
  return Number.isFinite(n) ? n : null;
};
const clampPct = (d: number | null) => Math.max(0, Math.min(100, d ?? 0));

/** The unit price after the line discount. */
export function netUnit(rate: unknown, discountPct: unknown): number {
  return (num(rate) ?? 0) * (1 - clampPct(num(discountPct)) / 100);
}

/** Margin in percent, one decimal; null when there is no cost or no price to measure it against. */
export function marginPct(cost: unknown, rate: unknown, discountPct: unknown): number | null {
  const c = num(cost);
  const net = netUnit(rate, discountPct);
  if (c === null || c < 0 || net <= 0) return null;
  return Math.round(((net - c) / net) * 1000) / 10;
}

/** The rate (before the line discount) that gives `margin` percent on `cost`; null when that cannot be done. Rounded to 2 dp. */
export function rateForMargin(cost: unknown, margin: unknown, discountPct: unknown): number | null {
  const c = num(cost);
  const m = num(margin);
  const d = clampPct(num(discountPct));
  if (c === null || c <= 0 || m === null || m >= 100 || m <= -1000 || d >= 100) return null;
  const net = c / (1 - m / 100);
  return Math.round((net / (1 - d / 100)) * 100) / 100;
}

export type CostedLine = SelectableLine & { qty: unknown; rate: unknown; discount_pct: unknown; unit_cost?: unknown };

export type MarginSummary = {
  /** Lines that count and carry a cost. */
  costed: number;
  /** Lines that count but have no cost yet. */
  uncosted: number;
  /** Selling amount of the costed lines only, so the margin is measured like for like. */
  revenue: number;
  cost: number;
  margin: number;
  /** null when no counted line carries a cost. */
  pct: number | null;
};

/** The margin of the lines that count toward the total (the chosen option, no quantity-break rows). */
export function marginSummary(lines: readonly CostedLine[]): MarginSummary {
  const counted = selectedLines(lines as CostedLine[]);
  let revenue = 0;
  let cost = 0;
  let costed = 0;
  let uncosted = 0;
  for (const l of counted) {
    const c = num(l.unit_cost);
    const qty = num(l.qty) ?? 0;
    if (c === null) { if (qty > 0 && (num(l.rate) ?? 0) > 0) uncosted += 1; continue; }
    costed += 1;
    revenue += qty * netUnit(l.rate, l.discount_pct);
    cost += qty * c;
  }
  const margin = revenue - cost;
  return { costed, uncosted, revenue, cost, margin, pct: costed > 0 && revenue > 0 ? Math.round((margin / revenue) * 1000) / 10 : null };
}

/** A cost read from a request body: a non-negative number, or null to clear it. Anything else is null too. */
export function parseUnitCost(v: unknown): number | null {
  const n = num(v);
  if (n === null || n < 0 || n > 1e10) return null;
  return Math.round(n * 10000) / 10000;
}
