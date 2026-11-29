import type { Explore, TalkRecord } from "./explore";

// Joining a tender's recorded costs onto explore records. PURE: costServer.ts reads the rows, this does the arithmetic.
// A line's cost is its unit cost times the live deal line's quantity; its covered amount is that deal line's own (discounted) amount.
// A line with no unit cost, no live deal line or no price has NO cost: unknown is never counted as zero.

export type CostBoqRow = { id: string; opportunity_id: string; line_id: string | null; unit_cost: number | string | null; removed_in_revision: boolean | null };
export type CostDealLine = { id: string; qty: number | string | null; rate: number | string | null; amount: number | string | null };

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export function lineCost(row: CostBoqRow, line: CostDealLine | undefined): { priced: boolean; cost: number; covered: number } | null {
  if (!line || row.removed_in_revision === true || !(Number(line.rate) > 0)) return null;
  const unit = row.unit_cost === null || row.unit_cost === "" ? NaN : Number(row.unit_cost);
  if (!Number.isFinite(unit) || unit <= 0) return { priced: true, cost: 0, covered: 0 };
  return { priced: true, cost: round2(unit * Number(line.qty)), covered: round2(Number(line.amount)) };
}

/** `by` says what an explore record is: one BOQ line, or one tender made of its lines. */
export function applyCosts(explore: Explore, by: "line" | "tender", boq: readonly CostBoqRow[], dealLines: readonly CostDealLine[]): Explore {
  const lineById = new Map(dealLines.map((l) => [l.id, l]));
  const totals = new Map<string, { c: number; cv: number; n: number; nc: number }>();
  for (const row of boq) {
    const got = lineCost(row, row.line_id ? lineById.get(row.line_id) : undefined);
    if (!got) continue;
    const key = by === "line" ? row.id : row.opportunity_id;
    const t = totals.get(key) ?? { c: 0, cv: 0, n: 0, nc: 0 };
    t.n += 1;
    if (got.covered > 0) { t.nc += 1; t.c = round2(t.c + got.cost); t.cv = round2(t.cv + got.covered); }
    totals.set(key, t);
  }
  const records = explore.records.map((r): TalkRecord => {
    const t = totals.get(r.id);
    return t ? { ...r, c: t.nc > 0 ? t.c : null, cv: t.nc > 0 ? t.cv : null, n: t.n, nc: t.nc } : { ...r, c: null, cv: null, n: 0, nc: 0 };
  });
  return { ...explore, records, cost: "yes" };
}
