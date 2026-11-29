// The quantities panel over the model: the lines of the estimate grouped as the price groups them, name left and quantity right.
// Pure. Quantities only: no cost and no amount is read here, and the panel's Total is the customer price the Price card shows.

export type QuantityRow = { key: string; name: string; qty: number; uom: string };
export type QuantityGroup = { key: string; name: string; rows: QuantityRow[] };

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
export function quantityGroups(lines: readonly LineLike[], groups: readonly { key: string; name: string }[] = []): QuantityGroup[] {
  const names = new Map(groups.map((g) => [g.key, g.name]));
  const out = new Map<string, QuantityGroup>();
  lines.forEach((l, i) => {
    const uom = (l.uom ?? "").trim();
    if (!(l.qty > 0) || uom.toLowerCase() === "cost") return;
    const key = l.group_key ?? "";
    if (!out.has(key)) out.set(key, { key, name: names.get(key) ?? (key ? title(key) : "Other"), rows: [] });
    out.get(key)!.rows.push({ key: `${l.code ?? "line"}-${i}`, name: l.description, qty: l.qty, uom });
  });
  return [...out.values()];
}
