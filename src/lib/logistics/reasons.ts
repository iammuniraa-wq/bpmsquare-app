export const REASON_KINDS = ["scrap", "count_difference", "return_customer", "return_supplier", "short_pick", "adjustment"] as const;
export type ReasonKind = (typeof REASON_KINDS)[number];

export const REASON_KIND_LABEL: Record<ReasonKind, string> = {
  scrap: "Scrap", count_difference: "Count difference", return_customer: "Customer return",
  return_supplier: "Return to supplier", short_pick: "Short pick", adjustment: "Adjustment",
};

/** Offered while a workspace has no list of its own for a kind; saved only when an admin edits the list. */
export const DEFAULT_REASONS: Record<ReasonKind, string[]> = {
  scrap: ["Damaged", "Expired", "Obsolete"],
  count_difference: ["Counting error", "Not booked", "Loss"],
  return_customer: ["Damaged in transit", "Wrong item", "Not needed"],
  return_supplier: ["Damaged", "Wrong item", "Quality"],
  short_pick: ["Not found", "Damaged"],
  adjustment: ["Correction"],
};
