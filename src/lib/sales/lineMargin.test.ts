import { describe, expect, it } from "vitest";
import { marginPct, marginSummary, netUnit, parseUnitCost, rateForMargin } from "./lineMargin";

describe("line margin", () => {
  it("measures the margin on the price after the discount", () => {
    expect(netUnit(200, 10)).toBe(180);
    expect(marginPct(150, 200, 0)).toBe(25);
    expect(marginPct(150, 200, 10)).toBe(16.7);
  });

  it("has no margin without a cost or without a price", () => {
    expect(marginPct("", 200, 0)).toBeNull();
    expect(marginPct(null, 200, 0)).toBeNull();
    expect(marginPct(100, 0, 0)).toBeNull();
  });

  it("a typed margin gives back the rate, discount kept", () => {
    expect(rateForMargin(182.1, 18, 0)).toBe(222.07);
    const r = rateForMargin(100, 20, 10)!;
    expect(marginPct(100, r, 10)).toBe(20);
    expect(rateForMargin(100, 100, 0)).toBeNull();
    expect(rateForMargin(0, 20, 0)).toBeNull();
    expect(rateForMargin(100, "x", 0)).toBeNull();
  });

  it("sums only the lines that count, and only the costed ones", () => {
    const s = marginSummary([
      { id: "a", amount: 0, qty: 10, rate: 200, discount_pct: 0, unit_cost: 150 },
      { id: "b", amount: 0, qty: 40, rate: 1534.09, discount_pct: 0, unit_cost: 1350 },
      { id: "c", amount: 0, qty: 1, rate: 500, discount_pct: 0, unit_cost: "" },
      { id: "d", amount: 0, qty: 5, rate: 999, discount_pct: 0, unit_cost: 1, break_of: "a" },
      { id: "e", amount: 0, qty: 5, rate: 999, discount_pct: 0, unit_cost: 1, group_id: "g1", group_type: "alternative" },
      { id: "f", amount: 0, qty: 1, rate: 100, discount_pct: 0, unit_cost: 50, group_id: "g2", group_type: "alternative", is_selected: true },
    ]);
    expect(s.costed).toBe(3);
    expect(s.uncosted).toBe(1);
    expect(s.cost).toBeCloseTo(1500 + 54000 + 50);
    expect(s.revenue).toBeCloseTo(2000 + 61363.6 + 100);
    expect(s.pct).toBe(12.5);
  });

  it("no cost anywhere means no margin figure", () => {
    expect(marginSummary([{ id: "a", amount: 0, qty: 1, rate: 10, discount_pct: 0 }]).pct).toBeNull();
  });

  it("reads a cost from a request safely", () => {
    expect(parseUnitCost("12.345678")).toBe(12.3457);
    expect(parseUnitCost(-1)).toBeNull();
    expect(parseUnitCost("abc")).toBeNull();
    expect(parseUnitCost(null)).toBeNull();
  });
});
