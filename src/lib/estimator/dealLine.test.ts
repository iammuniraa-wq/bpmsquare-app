import { describe, it, expect } from "vitest";
import { estimateActionMode, estimateLineFields, dealLinesPutBody, dealLineQuery } from "./dealLine";

const link = { opportunityId: "o1", lineId: "l1", no: 2 };

describe("estimateActionMode", () => {
  it("a tender estimate has no line action, even with a line", () => {
    expect(estimateActionMode({ forTender: true, dealLine: link })).toBe("tender");
    expect(estimateActionMode({ forTender: true })).toBe("tender");
  });
  it("an estimate opened from a deal line prices that line", () => {
    expect(estimateActionMode({ dealLine: link })).toBe("deal_line");
  });
  it("any other estimate keeps Create quote", () => {
    expect(estimateActionMode({})).toBe("plain");
    expect(estimateActionMode({ dealLine: null })).toBe("plain");
  });
});

describe("estimateLineFields", () => {
  it("the line total equals the estimate total", () => {
    const f = estimateLineFields({ qty: "9360", description: "Hollow core slabs" }, { ref: "EST-0008", name: "x", price: 2090632 }, false)!;
    expect(Math.round(Number(f.qty) * Number(f.rate))).toBe(2090632);
    expect(f.description).toBe("Hollow core slabs [Estimate EST-0008]");
  });
  it("no price, no change", () => {
    expect(estimateLineFields({ qty: "1", description: "a" }, { ref: null, name: "x", price: 0 }, false)).toBeNull();
  });
});

describe("dealLinesPutBody", () => {
  const rows = [
    { id: "l0", description: "Beams", uom: "m", qty: 10, rate: 5, discount_pct: 0 },
    { id: "l1", description: "Slabs", uom: "m2", qty: 9360, rate: 0, discount_pct: 0 },
  ];
  it("reprices only the named line and sends the others back unchanged", () => {
    const b = dealLinesPutBody(rows, "l1", { ref: "EST-8", name: "n", price: 2090632 })!;
    expect(b.lines).toHaveLength(2);
    expect(b.lines[0]).toMatchObject({ local_id: "l0", qty: "10", rate: "5" });
    expect(Math.round(Number(b.lines[1].qty) * Number(b.lines[1].rate))).toBe(2090632);
  });
  it("a line with no cost yet takes the estimate's unit cost, so the deal margin counts it", () => {
    const costed = rows.map((r) => ({ ...r, unit_cost: null }));
    const b = dealLinesPutBody(costed, "l1", { ref: "EST-8", name: "n", price: 2090632, cost: 1866636 })!;
    expect(Number(b.lines[1].unit_cost)).toBeCloseTo(1866636 / 9360, 1);
    expect("unit_cost" in b.lines[0]).toBe(false);
  });
  it("sends no cost where the deal lines carry no cost column", () => {
    const b = dealLinesPutBody(rows, "l1", { ref: "EST-8", name: "n", price: 2090632, cost: 1866636 })!;
    expect("unit_cost" in b.lines[1]).toBe(false);
  });
  it("a line that is not on the deal changes nothing", () => {
    expect(dealLinesPutBody(rows, "zz", { ref: null, name: "n", price: 10 })).toBeNull();
  });
});

describe("dealLineQuery", () => {
  it("carries deal, line and number", () => {
    expect(dealLineQuery(link)).toBe("opportunity=o1&deal_line=l1&deal_line_no=2");
  });
});
