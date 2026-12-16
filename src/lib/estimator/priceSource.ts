// Where an estimate line's price comes from, in a few plain words (ground rule 5: one line saying where each price came from).
// Pure. The order is the order of trust: a supplier's awarded price, a hand edit, the catalogue's cost price, a rate of the template.
// A rate whose label says "placeholder" is flagged, so a person sees at a glance which prices nobody has supplied yet.

import { costMetaOf } from "@/lib/tender/estimates/rules";
import { isBasisLine, isCheckLine } from "./basis";
import { readOverride } from "./overrides";
import type { TemplateRate, TemplateRule } from "./types";

export type PriceSourceKind = "supplier" | "hand" | "catalogue" | "price_list" | "parts" | "rate" | "typed" | "none";

export type PriceSource = {
  kind: PriceSourceKind;
  /** "Template rate: Grey cement price", "Supplier price: RFQ-0007 · Gulf Cement, 7 Dec 2026". */
  text: string;
  /** The price is a guess nobody has confirmed: edit the rate, or ask suppliers. */
  placeholder: boolean;
};

type LineLike = {
  code: string | null;
  group_key?: string | null;
  source: "rule" | "schedule" | "manual";
  unit_cost?: number | null;
  custom_data?: Record<string, unknown> | null;
  product?: { name: string } | null;
};

const when = (iso: string): string => {
  const d = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
};

export type RateSourceNote = { sku: string; name: string; as_of: string | null };

export function priceSourceOf(
  line: LineLike, rules: readonly Pick<TemplateRule, "code" | "cost">[], rates: readonly Pick<TemplateRate, "key" | "label">[],
  rateSources: Readonly<Record<string, RateSourceNote>> = {}, pricing: Readonly<Record<string, string>> = {},
): PriceSource {
  if (isBasisLine(line)) return { kind: "none", text: "A quantity, no cost", placeholder: false };
  if (isCheckLine(line)) return { kind: "none", text: "A check, no cost", placeholder: false };
  const meta = costMetaOf({ unit_cost: line.unit_cost ?? null, custom_data: line.custom_data ?? null });
  if (meta) return { kind: "supplier", text: `Supplier price: ${meta.ref ?? meta.source}, ${when(meta.as_of)}`, placeholder: false };
  if (line.source === "manual") return { kind: "typed", text: "Typed in by hand", placeholder: false };
  // A hand edit of the quantity or the text leaves the price where it came from.
  if ("unit_cost" in (readOverride(line.custom_data ?? null) ?? {})) return { kind: "hand", text: "Price changed by hand", placeholder: false };
  const rule = line.code ? rules.find((r) => r.code === line.code) : undefined;
  if (rule?.cost.kind === "rate") {
    const rateKey = rule.cost.rate;
    const rate = rates.find((x) => x.key === rateKey);
    const label = rate?.label ?? rateKey;
    const fromProduct = rateSources[rateKey];
    if (fromProduct) return { kind: "catalogue", text: `From product cost: ${fromProduct.name}${fromProduct.as_of ? `, ${when(fromProduct.as_of.slice(0, 10))}` : ""}`, placeholder: false };
    return { kind: "rate", text: `Template rate: ${label.replace(/\s*\(placeholder\)\s*$/i, "")}`, placeholder: /placeholder/i.test(label) };
  }
  if (rule?.cost.kind === "product" || line.product) {
    const name = line.product ? `: ${line.product.name}` : "";
    if (line.unit_cost == null) return { kind: "none", text: `No price yet${name}`, placeholder: false };
    const how = line.code ? pricing[line.code] : undefined;
    if (how === "engine") return { kind: "price_list", text: `Your price lists${name}`, placeholder: false };
    if (how === "kit_rollup") return { kind: "parts", text: `Cost of its parts${name}`, placeholder: false };
    if (how === "product_cost") return { kind: "catalogue", text: `Product cost price${name}`, placeholder: false };
    // Priced earlier and kept (a margin change), or by a version that did not record how: the product is known, the way is not.
    return { kind: "catalogue", text: `Product price${name}`, placeholder: false };
  }
  return { kind: "none", text: "Price source not recorded", placeholder: false };
}

// ── The cost by source ─────────────────────────────────────────────────────────────────────────────────────────────

export type SourcedLine = { description: string; qty: number; waste_pct: number; uom: string | null; unit_cost: number | null; cost_total: number | null; source: PriceSource };
export type CostSourceGroup = { id: string; label: string; unconfirmed: boolean; amount: number; lines: SourcedLine[] };

const GROUP: { id: string; label: string; kinds: PriceSourceKind[]; unconfirmed?: boolean }[] = [
  { id: "supplier", label: "Supplier prices", kinds: ["supplier"] },
  { id: "price_list", label: "Your price lists", kinds: ["price_list"] },
  { id: "catalogue", label: "Product cost prices", kinds: ["catalogue"] },
  { id: "parts", label: "Cost of the parts", kinds: ["parts"] },
  { id: "rate", label: "Template rates", kinds: ["rate"] },
  { id: "unconfirmed", label: "Template rates, not confirmed", kinds: ["rate"], unconfirmed: true },
  { id: "hand", label: "Entered by hand", kinds: ["hand", "typed"] },
  { id: "none", label: "Source not recorded", kinds: ["none"] },
];

/** The lines of an estimate with where each price came from, from what the estimate recorded (its totals) and its template. */
export function sourcedLines(
  lines: readonly (LineLike & { description: string; uom: string | null; qty: number; cost_total: number | null; product_id?: string | null; waste_pct?: number })[],
  ctx: { rules: readonly Pick<TemplateRule, "code" | "cost">[]; rates: readonly Pick<TemplateRate, "key" | "label">[]; rateSources?: Readonly<Record<string, RateSourceNote>>; pricing?: Readonly<Record<string, string>>; products?: Readonly<Record<string, { name: string }>> },
): SourcedLine[] {
  return lines.map((l) => ({
    description: l.description, qty: l.qty, waste_pct: l.waste_pct ?? 0, uom: l.uom, unit_cost: l.unit_cost ?? null, cost_total: l.cost_total,
    source: priceSourceOf({ ...l, unit_cost: l.unit_cost ?? null, product: l.product_id ? (ctx.products?.[l.product_id] ?? null) : null }, ctx.rules, ctx.rates, ctx.rateSources, ctx.pricing),
  }));
}

/** Every line that costs something, under the kind of price it has. The amounts add up to the cost of the lines given. */
export function groupBySource(lines: readonly SourcedLine[]): CostSourceGroup[] {
  const costed = lines.filter((l) => (l.cost_total ?? 0) !== 0);
  return GROUP.map((g) => {
    const mine = costed.filter((l) => g.kinds.includes(l.source.kind) && l.source.placeholder === !!g.unconfirmed);
    return { id: g.id, label: g.label, unconfirmed: !!g.unconfirmed, amount: mine.reduce((a, l) => a + (l.cost_total ?? 0), 0), lines: mine };
  }).filter((g) => g.lines.length > 0);
}
