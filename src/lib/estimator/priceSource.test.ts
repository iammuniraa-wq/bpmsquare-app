import { describe, expect, it } from "vitest";
import { priceSourceOf } from "./priceSource";

const rules = [
  { code: "cem", cost: { kind: "rate" as const, rate: "cement_cost_t" } },
  { code: "pipe", cost: { kind: "product" as const, sku: "P1" } },
];
const rates = [{ key: "cement_cost_t", label: "Grey cement price (placeholder)" }, { key: "x", label: "Crane" }];
const line = (o: Partial<Parameters<typeof priceSourceOf>[0]> = {}) => ({ code: "cem", group_key: "materials", source: "rule" as const, unit_cost: 280, custom_data: null, ...o });

describe("price source", () => {
  it("names the template rate and flags a placeholder", () => {
    expect(priceSourceOf(line(), rules, rates)).toEqual({ kind: "rate", text: "Template rate: Grey cement price (placeholder)", placeholder: true });
    expect(priceSourceOf(line({ code: "cem" }), rules, [{ key: "cement_cost_t", label: "Cement" }]).placeholder).toBe(false);
  });
  it("prefers a supplier's awarded price while the cost is still that price", () => {
    const meta = { unit_cost: 301, as_of: "2026-12-07", source: "rfq", ref: "RFQ-0007 · Gulf Cement" };
    const s = priceSourceOf(line({ unit_cost: 301, custom_data: { override: { unit_cost: 301, cost_meta: meta } } }), rules, rates);
    expect(s.kind).toBe("supplier");
    expect(s.text).toContain("RFQ-0007 · Gulf Cement");
    expect(s.text).toContain("2026");
    expect(s.placeholder).toBe(false);
    // edited again afterwards: the old meta no longer counts
    expect(priceSourceOf(line({ unit_cost: 310, custom_data: { override: { unit_cost: 310, cost_meta: meta } } }), rules, rates).kind).toBe("hand");
  });
  it("says typed, catalogue and quantity lines for what they are", () => {
    expect(priceSourceOf(line({ source: "manual", code: null }), rules, rates).kind).toBe("typed");
    expect(priceSourceOf(line({ code: "pipe" }), rules, rates).kind).toBe("catalogue");
    expect(priceSourceOf(line({ group_key: "basis" }), rules, rates)).toEqual({ kind: "none", text: "A quantity, no cost", placeholder: false });
    expect(priceSourceOf(line({ group_key: "checks" }), rules, rates).text).toBe("A check, no cost");
  });
  it("falls back to the rate key when the rate is gone from the template", () => {
    expect(priceSourceOf(line(), rules, []).text).toBe("Template rate: cement_cost_t");
  });
});
