// The quantities panel over the model: the lines of the estimate grouped as the price groups them, name left and quantity right, and
// each group's COST (internal: the panel is on the estimator's own page, never in the customer preview or a quote). Pure. The panel's
// Total is the customer price the Price card shows; a group's figure is its cost and is labelled so.

export type QuantityRow = { key: string; name: string; qty: number; uom: string };
export type QuantityGroup = {
  key: string; name: string; rows: QuantityRow[];
  /** The group's cost from the same computation as the total (before margin and VAT); null when the totals do not carry it. */
  cost: number | null;
  /** The move against the saved estimate's cost for the group; null when there is nothing to compare with. */
  change: number | null;
};

type LineLike = { code: string | null; group_key: string | null; description: string; uom: string | null; qty: number };

const title = (key: string) => key.replace(/[_-]+/g, " ").replace(/^./, (ch) => ch.toUpperCase());

/** A quantity as people write it: whole numbers plain, anything else to at most two decimals, thousands separated. */
export function quantityText(n: number): string {
  return n.toLocaleString("en-US", { maximumFractionDigits: Math.abs(n) >= 100 ? 0 : 2 });
}

/**
 * The lines that measure something, in their groups and in the order they are computed. A line with no quantity is left out, and so is
 * a line measured in money (an overhead worked out as a share of cost): that is a cost, not a quantity.
 */
export function quantityGroups(
  lines: readonly LineLike[],
  groups: readonly { key: string; name: string; cost?: number }[] = [],
  /** The saved estimate's groups, while the page shows unsaved changes of it. */
  saved?: readonly { key: string; cost?: number }[] | null,
): QuantityGroup[] {
  const names = new Map(groups.map((g) => [g.key, g.name]));
  const was = new Map((saved ?? []).map((g) => [g.key, g.cost]));
  const out = new Map<string, QuantityGroup>();
  // Every group of the totals is listed, in their order, so a group that is all money (an overhead) still shows its cost.
  for (const g of groups) {
    const cost = typeof g.cost === "number" && Number.isFinite(g.cost) ? g.cost : null;
    const before = was.get(g.key);
    out.set(g.key, { key: g.key, name: g.name, rows: [], cost, change: saved && cost !== null && typeof before === "number" ? Math.round((cost - before) * 100) / 100 : null });
  }
  lines.forEach((l, i) => {
    const uom = (l.uom ?? "").trim();
    if (!(l.qty > 0) || uom.toLowerCase() === "cost") return;
    const key = l.group_key ?? "";
    if (!out.has(key)) out.set(key, { key, name: names.get(key) ?? (key ? title(key) : "Other"), rows: [], cost: null, change: null });
    out.get(key)!.rows.push({ key: `${l.code ?? "line"}-${i}`, name: l.description, qty: l.qty, uom });
  });
  return [...out.values()].filter((g) => g.rows.length > 0 || (g.cost !== null && g.cost !== 0));
}
