import { roundTo } from "./money";

// Three-way match of a supplier bill (design 9.3): the bill against the purchase order and what was received. Pure; run when a
// draft is saved and again when it is posted, so a receipt or another bill in between is seen.

export type LineMatch = "none" | "ok" | "qty_over" | "price_diff" | "no_receipt";
export type MatchTolerance = { qty_pct: number; price_pct: number };
export type MatchInput = {
  /** No order line: freight, a service, anything billed without an order. */
  poLineId: string | null;
  qty: number;
  rate: number;
  poRate?: number;
  /** Received so far on the order line (Logistics receipts, or qty_received without Logistics). */
  received?: number;
  /** Billed on posted bills before this one (credits already netted). */
  billedBefore?: number;
  /** The order line is a stock item, so it needs a receipt before it can be billed. */
  stockItem?: boolean;
};

export function matchLine(l: MatchInput, tol: MatchTolerance): LineMatch {
  if (!l.poLineId) return "none";
  const received = Number(l.received ?? 0);
  const before = Number(l.billedBefore ?? 0);
  if (l.stockItem && received <= 0) return "no_receipt";
  if (received > 0 && roundTo(before + l.qty, 4) > roundTo(received * (1 + tol.qty_pct / 100), 4)) return "qty_over";
  if (l.poRate !== undefined && l.poRate > 0 && Math.abs(l.rate - l.poRate) / l.poRate * 100 > tol.price_pct + 1e-9) return "price_diff";
  return "ok";
}

/** The bill's overall state: matched when every line is ok or has no order, none when no line has an order. */
export function billMatch(lines: LineMatch[]): "none" | "matched" | "mismatch" {
  if (lines.every((m) => m === "none")) return "none";
  return lines.every((m) => m === "ok" || m === "none") ? "matched" : "mismatch";
}

export const MATCH_LABEL: Record<LineMatch, string> = {
  none: "No order", ok: "Matches", qty_over: "More than received", price_diff: "Price differs", no_receipt: "Nothing received",
};
