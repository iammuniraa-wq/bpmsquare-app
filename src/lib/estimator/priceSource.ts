// Where an estimate line's price comes from, in a few plain words (ground rule 5: one line saying where each price came from).
// Pure. The order is the order of trust: a supplier's awarded price, a hand edit, the catalogue's cost price, a rate of the template.
// A rate whose label says "placeholder" is flagged, so a person sees at a glance which prices nobody has supplied yet.

import { costMetaOf } from "@/lib/tender/estimates/rules";
import { isBasisLine, isCheckLine } from "./basis";
import { readOverride } from "./overrides";
import type { TemplateRate, TemplateRule } from "./types";

export type PriceSourceKind = "supplier" | "hand" | "catalogue" | "rate" | "typed" | "none";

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
  unit_cost: number | null;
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
  rateSources: Readonly<Record<string, RateSourceNote>> = {},
): PriceSource {
  if (isBasisLine(line)) return { kind: "none", text: "A quantity, no cost", placeholder: false };
  if (isCheckLine(line)) return { kind: "none", text: "A check, no cost", placeholder: false };
  const meta = costMetaOf({ unit_cost: line.unit_cost, custom_data: line.custom_data ?? null });
  if (meta) return { kind: "supplier", text: `Supplier price: ${meta.ref ?? meta.source}, ${when(meta.as_of)}`, placeholder: false };
  if (line.source === "manual") return { kind: "typed", text: "Typed in by hand", placeholder: false };
  if (readOverride(line.custom_data ?? null) !== null) return { kind: "hand", text: "Edited by hand", placeholder: false };
  const rule = line.code ? rules.find((r) => r.code === line.code) : undefined;
  if (rule?.cost.kind === "rate") {
    const rateKey = rule.cost.rate;
    const rate = rates.find((x) => x.key === rateKey);
    const label = rate?.label ?? rateKey;
    const fromProduct = rateSources[rateKey];
    if (fromProduct) return { kind: "rate", text: `From product cost: ${fromProduct.name}${fromProduct.as_of ? `, ${when(fromProduct.as_of.slice(0, 10))}` : ""}`, placeholder: false };
    return { kind: "rate", text: `Template rate: ${label}`, placeholder: /placeholder/i.test(label) };
  }
  if (rule?.cost.kind === "product" || line.product) return { kind: "catalogue", text: `Catalogue cost price${line.product ? `: ${line.product.name}` : ""}`, placeholder: false };
  return { kind: "none", text: "No price source", placeholder: false };
}
