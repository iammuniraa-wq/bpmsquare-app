import type { PriceView } from "@/lib/estimator/preview";

// What the sticky price bar of the estimate page says. Pure. It reads the SAME price view and the same live status as the Price
// card, so the two can never disagree: the bar only decides whether there is a current figure to show, and if not, why.

type Status = "ready" | "pricing" | "unavailable";

/** A view the customer price can be read from: it built its sections and has no problem. The Price card and the bar share this. */
export function isPriced(view: PriceView | null | undefined): boolean {
  return !!view && view.problems.length === 0 && view.sections.length > 0;
}

export type PriceBarState =
  /** `delta` is the move against the saved price (null when there is nothing to compare with, or while the figure is being updated). */
  | { kind: "price"; total: number; updating: boolean; delta: number | null }
  /** No current figure. `warn` marks a reason the person has to act on (inputs that do not compute, the catalogue not answering). */
  | { kind: "none"; reason: string; updating: boolean; warn: boolean };

export const NO_CATALOGUE = "Could not price from the catalogue.";

export function priceBarState(a: {
  view: PriceView | null;
  status: Status;
  /** Why the inputs on screen do not compute. The view is then the last one that did, which is not the price of what is typed. */
  issue?: string;
  notes: readonly string[];
  /** The page's own reason there is nothing to quote. */
  blocked: string | null;
  /** The saved price including VAT, when the page shows unsaved changes of a saved estimate. */
  savedTotal: number | null;
  /**
   * A tender estimate: the figure is its cost before VAT (what the BOQ is priced from), now and as saved, instead of the customer total.
   * The same checks decide whether there is a current figure at all.
   */
  cost?: { now: number | null; saved: number | null };
}): PriceBarState {
  if (a.issue) return { kind: "none", reason: a.issue, updating: false, warn: true };
  const updating = a.status === "pricing";
  // The catalogue did not answer. Costs found for other inputs were dropped (costsToApply), so a view that is still priced needs none.
  if (a.status === "unavailable" && !isPriced(a.view)) return { kind: "none", reason: a.notes[0] ?? NO_CATALOGUE, updating: false, warn: true };
  if (!isPriced(a.view)) return { kind: "none", reason: a.blocked ?? a.view?.problems[0] ?? "Fill in the details to see a price.", updating, warn: false };
  if (a.cost && a.cost.now == null) return { kind: "none", reason: a.blocked ?? "Fill in the details to see a price.", updating, warn: false };
  const total = a.cost ? (a.cost.now as number) : a.view!.total;
  const savedTotal = a.cost ? a.cost.saved : a.savedTotal;
  const delta = updating || savedTotal == null ? null : Math.round((total - savedTotal) * 100) / 100;
  return { kind: "price", total, updating, delta };
}

/**
 * The unit costs a catalogue-priced preview may apply. A saved estimate's own costs (`fixed`) always; the catalogue's answer for
 * the inputs on screen; and, only while a newer answer is on its way, the previous answer (the page says it is updating). Once the
 * catalogue request has FAILED, an answer found for other inputs is dropped: it would price the new quantities at the old product's
 * cost and show that as the price.
 */
export function costsToApply(
  fixed: Record<string, number> | undefined,
  costs: { key: string; unit_costs: Record<string, number> } | null,
  key: string,
  failed: boolean,
): Record<string, number> | undefined {
  if (fixed) return fixed;
  if (!costs) return undefined;
  if (costs.key === key) return costs.unit_costs;
  return failed ? undefined : costs.unit_costs;
}
