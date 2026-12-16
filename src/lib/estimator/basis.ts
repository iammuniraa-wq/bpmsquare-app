// "Basis" lines: the quantities a precast-style estimate is worked out from (slabs, area, volume, weight, truck loads).
// They are ordinary rule lines at no cost, in the group named "Basis", so the Materials tab shows what everything was derived
// from and later rules read them as `qty_<code>`. Because they cost nothing they never reach a customer (a quote line that
// prices to zero is dropped), an ERP file (the export skips them) or a supplier (they are not "missing costs"). Pure.

import { groupSlug } from "./types";

export const BASIS_GROUP = "Basis";
export const BASIS_GROUP_KEY = groupSlug(BASIS_GROUP);
/** The group of zero-cost engineering checks ("span above the table limit"); a line here means something needs a look. */
export const CHECKS_GROUP = "Checks";
export const CHECKS_GROUP_KEY = groupSlug(CHECKS_GROUP);

type Keyed = { group_key?: string | null };

export const isBasisLine = (l: Keyed): boolean => (l.group_key ?? "") === BASIS_GROUP_KEY;
export const isCheckLine = (l: Keyed): boolean => (l.group_key ?? "") === CHECKS_GROUP_KEY;
/** Lines that are measurements or warnings, not things that are bought or done. */
export const isNonCostLine = (l: Keyed): boolean => isBasisLine(l) || isCheckLine(l);

type MeasureLine = Keyed & { qty: number; uom: string | null; code?: string | null; description?: string };

export type Measures = {
  /** First basis line in m2 (what the job covers). */
  area_m2: number | null;
  /** First basis line in m3 (the concrete). */
  volume_m3: number | null;
  /** First basis line in t. */
  weight_t: number | null;
  /** First basis line in nr (how many pieces). */
  count: number | null;
};

const norm = (u: string | null): string => (u ?? "").toLowerCase().replace(/²/g, "2").replace(/³/g, "3").trim();

/** What the job measures, read from its basis lines by unit. Null for a template with no basis lines. */
export function measuresOf(lines: readonly MeasureLine[]): Measures {
  const first = (units: string[]): number | null => {
    const hit = lines.find((l) => isBasisLine(l) && l.qty > 0 && units.includes(norm(l.uom)));
    return hit ? hit.qty : null;
  };
  return { area_m2: first(["m2"]), volume_m3: first(["m3"]), weight_t: first(["t"]), count: first(["nr", "pcs"]) };
}

/** The quantity of the basis line with this code (for a table of derived quantities), 0 when it is not there. */
export function basisQty(lines: readonly (MeasureLine & { code?: string | null })[], code: string): number {
  return lines.find((l) => isBasisLine(l) && l.code === code)?.qty ?? 0;
}
