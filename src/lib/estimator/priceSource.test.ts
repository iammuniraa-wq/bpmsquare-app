import { describe, expect, it } from "vitest";
import { groupBySource, priceSourceOf, sourcedLines } from "./priceSource";

const rules = [
  { code: "cem", cost: { kind: "rate" as const, rate: "cement_cost_t" } },
  { code: "pipe", cost: { kind: "product" as const, sku: "P1" } },
];
const rates = [{ key: "cement_cost_t", label: "Grey cement price (placeholder)" }, { key: "x", label: "Crane" }];
const line = (o: Partial<Parameters<typeof priceSourceOf>[0]> = {}) => ({ code: "cem", group_key: "materials", source: "rule" as const, unit_cost: 280, custom_data: null, ...o });

describe("price source", () => {
  it("names the template rate and flags a placeholder", () => {
    expect(priceSourceOf(line(), rules, rates)).toEqual({ kind: "rate", text: "Template rate: Grey cement price", placeholder: true });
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
  it("says how a product line was priced, and only what was recorded", () => {
    const l = line({ code: "pipe", product: { name: "DN300 pipe" } });
    expect(priceSourceOf(l, rules, rates, {}, { pipe: "engine" }).text).toBe("Your price lists: DN300 pipe");
    expect(priceSourceOf(l, rules, rates, {}, { pipe: "kit_rollup" }).text).toBe("Cost of its parts: DN300 pipe");
    expect(priceSourceOf(l, rules, rates, {}, { pipe: "product_cost" }).text).toBe("Product cost price: DN300 pipe");
    // kept from an earlier pricing, or not recorded: no claim about where the figure came from
    expect(priceSourceOf(l, rules, rates, {}, { pipe: "reused" }).text).toBe("Product price: DN300 pipe");
    expect(priceSourceOf(l, rules, rates).text).toBe("Product price: DN300 pipe");
    expect(priceSourceOf(line({ code: "pipe", unit_cost: null }), rules, rates).text).toBe("No price yet");
    expect(priceSourceOf(line({ code: "gone" }), rules, rates).text).toBe("Price source not recorded");
  });
  it("leaves the price where it came from when only the quantity was changed by hand", () => {
    expect(priceSourceOf(line({ custom_data: { override: { qty: 4 } } }), rules, rates).kind).toBe("rate");
    expect(priceSourceOf(line({ custom_data: { override: { unit_cost: 9 } } }), rules, rates).text).toBe("Price changed by hand");
  });
  it("groups the cost by source and adds up to the whole cost", () => {
    const l = (o: object) => ({ code: "cem", description: "Cement", uom: "t", qty: 2, source: "rule" as const, unit_cost: 280, cost_total: 560, custom_data: null, ...o });
    const g = groupBySource(sourcedLines([
      l({}), l({ code: "pipe", product_id: "p1", cost_total: 100 }), l({ code: null, source: "manual", cost_total: 40 }), l({ code: "gone", cost_total: 5 }), l({ group_key: "basis", cost_total: 0 }),
    ], { rules, rates, pricing: { pipe: "product_cost" }, products: { p1: { name: "DN300 pipe" } } }));
    expect(g.map((x) => [x.id, x.amount])).toEqual([["catalogue", 100], ["unconfirmed", 560], ["hand", 40], ["none", 5]]);
    expect(g.find((x) => x.id === "unconfirmed")?.unconfirmed).toBe(true);
  });
  it("falls back to the rate key when the rate is gone from the template", () => {
    expect(priceSourceOf(line(), rules, []).text).toBe("Template rate: cement_cost_t");
  });
});
