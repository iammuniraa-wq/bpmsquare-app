import { describe, it, expect } from "vitest";
import { priceFromEstimate, withEstimateTag, estimateRefOf, stripEstimateTag } from "./lineEstimate";

describe("priceFromEstimate", () => {
  it("empty or zero quantity: quantity 1 at the whole price", () => {
    expect(priceFromEstimate(1200, "")).toEqual({ qty: "1", rate: "1200" });
    expect(priceFromEstimate(1200, "0")).toEqual({ qty: "1", rate: "1200" });
  });
  it("a quantity spreads the lump sum into a unit price", () => {
    expect(priceFromEstimate(1200, "4")).toEqual({ qty: "4", rate: "300" });
    expect(priceFromEstimate(100, "3")).toEqual({ qty: "3", rate: "33.333333" });
  });
  it("the line total equals the estimate total for a large quantity", () => {
    const r = priceFromEstimate(2090632, "9360")!;
    expect(Math.round(Number(r.qty) * Number(r.rate))).toBe(2090632);
    // the old two-place rate gave 2,090,650
    expect(Math.round(9360 * (Math.round((2090632 / 9360) * 100) / 100))).toBe(2090650);
  });
  it("no price, no change", () => {
    expect(priceFromEstimate(0, "2")).toBeNull();
    expect(priceFromEstimate(null, "2")).toBeNull();
  });
});

describe("estimate tag", () => {
  it("adds, reads, replaces and strips", () => {
    const d = withEstimateTag("Wall panel", "EST-0006");
    expect(d).toBe("Wall panel [Estimate EST-0006]");
    expect(estimateRefOf(d)).toBe("EST-0006");
    expect(withEstimateTag(d, "EST-0007")).toBe("Wall panel [Estimate EST-0007]");
    expect(stripEstimateTag(d)).toBe("Wall panel");
    expect(estimateRefOf("Wall panel")).toBeNull();
  });
});
