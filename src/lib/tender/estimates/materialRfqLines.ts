import type { ComposerLine } from "@/components/rfq/RfqComposer";
import { isNonCostLine } from "@/lib/estimator/basis";
import { costMetaOf, type EstLine } from "./rules";

// Kept apart from rfqLines.ts on purpose: that file is guarded so it never touches a cost figure. This one reads whether a line has a
// price (to word the on-screen hint), but the line it returns carries only description, unit and quantity, like the other.

/**
 * The starting lines of an RFQ for the materials of an estimate (precast estimates priced from the template's own rates): every material
 * line with a quantity, whether or not it already has a cost, so suppliers can confirm or replace the rate. A line a supplier award already
 * priced is left out (it has its price), and so are the zero-cost Basis and Checks lines. The same source_line_id contract as the
 * missing-costs list, so an award writes the price back to the line. Pure.
 */
export function materialRfqLines(lines: readonly EstLine[]): ComposerLine[] {
  return lines
    .filter((l) => l.component === "materials" && Number(l.qty) > 0 && !isNonCostLine(l) && !costMetaOf({ unit_cost: l.unit_cost, custom_data: l.custom_data }))
    .map((l) => ({
      source_line_id: l.id,
      product_id: l.product_id,
      description: l.description,
      uom: l.uom,
      qty: Number(l.qty),
      include: true,
      hint: l.unit_cost != null && Number(l.unit_cost) > 0 ? "rate to confirm" : "no cost yet",
    }));
}
