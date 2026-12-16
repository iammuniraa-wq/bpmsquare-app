// Pricing ONE quote line from an estimate ("Price with estimate").
// An estimate's selling price (totals.price, before VAT) is a lump sum for the whole piece of work, so a line takes it as its amount:
// quantity empty or zero -> quantity 1 and that price as the rate; otherwise the rate is the price spread over the line's quantity.
// The source estimate is remembered on the line as a trailing "[Estimate EST-0006]" in its description: lines have no
// estimate column (adding one is a migration), and the tag survives every save route unchanged.

const TAG_RE = /\s*\[Estimate ([A-Za-z0-9_-]+)\]\s*$/;

export function estimateRefOf(description: string): string | null {
  const m = TAG_RE.exec(description ?? "");
  return m ? m[1] : null;
}

export function stripEstimateTag(description: string): string {
  return (description ?? "").replace(TAG_RE, "");
}

export function withEstimateTag(description: string, ref: string): string {
  const base = stripEstimateTag(description).trim();
  return base ? `${base} [Estimate ${ref}]` : `[Estimate ${ref}]`;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
// Six places, not two: a unit price held to two places times a large quantity drifts from the estimate's total (SAR 2,090,632 over 9,360 m2
// became 2,090,650). The line's rate column is numeric(12,2), so the database still stores two places and the amount saved with the line
// stays exact; widening that column (see the SQL proposed in the commit) makes the displayed rate exact as well.
const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

/** The qty and rate a line takes from an estimate's selling price; null when the estimate has no usable price. */
export function priceFromEstimate(price: number | null | undefined, qtyText: string): { qty: string; rate: string } | null {
  if (price == null || !Number.isFinite(price) || price <= 0) return null;
  const qty = parseFloat(qtyText);
  if (!Number.isFinite(qty) || qty <= 0) return { qty: "1", rate: String(round2(price)) };
  return { qty: qtyText, rate: String(round6(price / qty)) };
}
