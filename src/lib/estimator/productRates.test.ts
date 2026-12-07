import { describe, expect, it } from "vitest";
import { applyProductRates, rateSkus, unitFactor, type RateProduct } from "./productRates";
import { priceSourceOf } from "./priceSource";
import { validateTemplate } from "./template";
import type { EstimateTemplateBody, TemplateRate } from "./types";

const rate = (o: Partial<TemplateRate>): TemplateRate => ({ key: "cement_cost_t", label: "Grey cement price (placeholder)", unit: "per t", value: 280, low: 240, high: 330, ...o });
const tpl = (rates: TemplateRate[]): EstimateTemplateBody => ({ inputs: [], rates, rules: [] });
const prod = (o: Partial<RateProduct>): RateProduct => ({ name: "Cement CEM I", sku: "0101020001", uom: "t", cost_price: 310, cost_price_as_of: "2026-12-01", ...o });
const map = (p: RateProduct) => new Map([[p.sku, p]]);

describe("a rate that points at a product", () => {
  it("takes the product's cost, drops the placeholder's risk range and says where it came from", () => {
    const r = applyProductRates(tpl([rate({ product_sku: "0101020001" })]), map(prod({})));
    expect(r.template.rates[0]).toMatchObject({ value: 310 });
    expect(r.template.rates[0]).not.toHaveProperty("low");
    expect(r.used.cement_cost_t).toEqual({ sku: "0101020001", name: "Cement CEM I", cost: 310, as_of: "2026-12-01" });
  });
  it("converts kilograms to tonnes and back, and refuses units it cannot compare", () => {
    expect(unitFactor("kg", "per t")).toBeCloseTo(0.001);
    expect(applyProductRates(tpl([rate({ product_sku: "0101020001" })]), map(prod({ uom: "kg", cost_price: 0.31 }))).template.rates[0].value).toBe(310);
    const bad = applyProductRates(tpl([rate({ product_sku: "0101020001" })]), map(prod({ uom: "bag" })));
    expect(bad.template.rates[0].value).toBe(280);
    expect(bad.notes.join(" ")).toMatch(/priced per bag/);
  });
  it("keeps the placeholder when the product is missing or has no cost, and leaves unmapped rates alone", () => {
    const t = tpl([rate({ product_sku: "NOPE" }), rate({ key: "b", product_sku: "0101020001" }), rate({ key: "c" })]);
    const r = applyProductRates(t, map(prod({ cost_price: null })));
    expect(r.template.rates.map((x) => x.value)).toEqual([280, 280, 280]);
    expect(r.notes).toHaveLength(2);
    expect(Object.keys(r.used)).toEqual([]);
    expect(rateSkus(t.rates)).toEqual(["NOPE", "0101020001"]);
  });
  it("is kept by the template check, and the price source reads from product cost, not placeholder", () => {
    const v = validateTemplate({ inputs: [], rates: [rate({ product_sku: " 0101020001 " })], rules: [{ code: "a", group: "G", description: "d", uom: "t", qty: "1", component: "materials", cost: { kind: "rate", rate: "cement_cost_t" } }] });
    expect(v.template?.rates[0].product_sku).toBe("0101020001");
    const src = priceSourceOf({ code: "a", source: "rule", unit_cost: 310 }, [{ code: "a", cost: { kind: "rate", rate: "cement_cost_t" } }], [rate({})], { cement_cost_t: { sku: "0101020001", name: "Cement CEM I", as_of: "2026-12-01" } });
    expect(src.text).toMatch(/^From product cost: Cement CEM I/);
    expect(src.placeholder).toBe(false);
  });
});
