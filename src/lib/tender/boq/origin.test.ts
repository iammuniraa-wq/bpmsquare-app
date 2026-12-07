import { describe, expect, it } from "vitest";
import { sourceGroupOf, sourceMix } from "./origin";
import { filterCounts } from "./table";

type Over = Partial<{ priced: boolean; price_source: "manual" | "supplier" | null; amount: number }>;
const row = (o: Over = {}) => ({
  item_no: "1", row_no: 1, priced: true, removed: false, amount: 100, price_source: null as "manual" | "supplier" | null, price_source_ref: null, unit_cost: null, stale: false, stale_accepted: false, ...o,
});

describe("one meaning of unpriced", () => {
  it("a row with a rate but no recorded source is priced, and counts as typed", () => {
    expect(sourceGroupOf({ priced: true, price_source: null })).toBe("typed");
    expect(sourceGroupOf({ priced: false, price_source: "supplier" })).toBe("unpriced");
  });
  it("the legend and the chip count the same rows", () => {
    const lines = [row(), row({ priced: false, amount: 0 }), row({ price_source: "supplier" })];
    const legend = sourceMix(lines).find((p) => p.group === "unpriced")?.rows ?? 0;
    expect(legend).toBe(filterCounts(lines).unpriced);
  });
});
