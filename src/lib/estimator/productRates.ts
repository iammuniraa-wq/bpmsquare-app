import type { EstimateTemplateBody, TemplateRate } from "./types";

// A rate may point at a product (TemplateRate.product_sku): when that product has a cost price, the cost IS the rate when an estimate is
// priced. Pure. The template's own value stays as the placeholder for a product that is missing, has no cost, or counts in a unit the
// rate cannot be converted to. Tonnes and kilograms convert; anything else must match as written, and when it does not the placeholder
// stays and the line says why, so a wrong unit never becomes a silent wrong price.

export type RateProduct = {
  name: string; sku: string; uom: string | null; cost_price: number | null; cost_price_as_of: string | null;
  /** The newest purchase price in the product's unit, when the ERP sync brings one (migration 0289). Only ever a warning, never the cost. */
  last_purchase_price?: number | null; last_purchase_on?: string | null;
};

/** A last purchase this much above the cost used is worth a line: the next stock will cost more than the estimate assumes. */
export const PURCHASE_ABOVE_COST = 0.05;

export type RateSource = { sku: string; name: string; cost: number; as_of: string | null };

export type ProductRateResult = { template: EstimateTemplateBody; used: Record<string, RateSource>; notes: string[] };

const norm = (s: string): string => s.toLowerCase().replace(/^per\s+/, "").replace(/[^a-z0-9³²]/g, "");

const TONNE = new Set(["t", "ton", "tons", "tonne", "tonnes", "mt"]);
const KG = new Set(["kg", "kgs", "kilo", "kilogram", "kilograms"]);

/** How many rate units one product unit is (1 t is 1000 kg), or null when the two cannot be compared. */
export function unitFactor(productUom: string | null, rateUnit: string): number | null {
  const p = norm(productUom ?? "");
  const r = norm(rateUnit);
  if (!p || !r) return null;
  if (p === r) return 1;
  if (TONNE.has(p) && KG.has(r)) return 1000;
  if (KG.has(p) && TONNE.has(r)) return 1 / 1000;
  return null;
}

export const rateSkus = (rates: readonly TemplateRate[]): string[] => [...new Set(rates.map((r) => r.product_sku).filter((s): s is string => !!s))];

export function applyProductRates(template: EstimateTemplateBody, products: ReadonlyMap<string, RateProduct>): ProductRateResult {
  const used: Record<string, RateSource> = {};
  const notes: string[] = [];
  if (!template.rates.some((r) => r.product_sku)) return { template, used, notes };
  const rates = template.rates.map((r) => {
    if (!r.product_sku) return r;
    const p = products.get(r.product_sku);
    if (!p) { notes.push(`Rate "${r.label}": no product with SKU ${r.product_sku}, so its own value is used.`); return r; }
    if (!(p.cost_price !== null && p.cost_price > 0)) { notes.push(`Rate "${r.label}": ${p.name} has no cost price yet, so its own value is used.`); return r; }
    // A cost per product unit becomes a cost per rate unit: 0.28 per kg is 280 per t.
    const f = unitFactor(p.uom, r.unit);
    if (f === null) { notes.push(`Rate "${r.label}": ${p.name} is priced per ${p.uom ?? "unit"} but the rate is ${r.unit || "unitless"}, so its own value is used.`); return r; }
    const value = Math.round((p.cost_price / f) * 10_000) / 10_000;
    used[r.key] = { sku: p.sku, name: p.name, cost: value, as_of: p.cost_price_as_of };
    const last = p.last_purchase_price != null && p.last_purchase_price > 0 ? Math.round((p.last_purchase_price / f) * 10_000) / 10_000 : null;
    if (last !== null && value > 0 && last > value * (1 + PURCHASE_ABOVE_COST)) {
      notes.push(`Rate "${r.label}": the last purchase${p.last_purchase_on ? ` (${p.last_purchase_on})` : ""} was ${last} per ${r.unit.replace(/^per\s+/i, "")}, ${Math.round((last / value - 1) * 100)}% above the cost used (${value}).`);
    }
    // The placeholder's risk range described the placeholder, not a cost read from the product.
    const { low: _low, high: _high, ...rest } = r;
    return { ...rest, value };
  });
  return { template: { ...template, rates }, used, notes };
}
