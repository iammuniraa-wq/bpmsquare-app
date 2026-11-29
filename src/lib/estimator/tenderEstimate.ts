// An estimate made for a tender (GCC tender deals): the row carries the tender deal it belongs to (`estimates.opportunity_id`, set only
// by the gated create route). Pure, so the routes, the screens and the tests share the one rule.
//
// Owner decision 2026-11-29: markup is added only on the BOQ line. A tender estimate is cost, so its margin is always 0: on create, on
// save, on recalculate and on a hand edit of a line. A standard estimate keeps its own margin. Stored rows are not rewritten; a tender
// estimate saved before the rule takes margin 0 the next time it is saved.

export const isTenderEstimate = (e: unknown): boolean => {
  const id = (e as { opportunity_id?: unknown } | null | undefined)?.opportunity_id;
  return typeof id === "string" && id.trim() !== "";
};

/** The margin an estimate is computed with: 0 for a tender estimate, else what was asked for. */
export const marginFor = (e: unknown, asked: number): number => (isTenderEstimate(e) ? 0 : asked);

export const TENDER_MARGIN_TEXT = "Markup is added on the BOQ line.";

// Owner decision 2026-11-29: the large figure of a tender estimate is its cost, the figure the BOQ is priced from, never a total with VAT.
export const COST_FOR_BOQ_LABEL = "Cost for BOQ, excl. VAT";
export const COST_FOR_BOQ_TIP = "All cost lines of this estimate, overhead included, before VAT. BOQ lines are priced from it; markup is added on the BOQ line.";
