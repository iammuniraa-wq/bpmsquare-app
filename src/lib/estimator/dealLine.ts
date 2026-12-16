import { priceFromEstimate, withEstimateTag, stripEstimateTag } from "./lineEstimate";

// "Use on deal line": an estimate opened from a deal line's "Price with estimate" > New estimate carries that line with it, and the
// estimate page offers one action that prices the line from the estimate. These are the pure parts (shared with the line editor's own
// picker, so both give the same qty, rate and total); the page wiring and the save are in the estimate workspace.

export type DealLineLink = { opportunityId: string; lineId: string; /** 1-based position of the line on the deal, for the button label. */ no: number };

export type EstimateActionMode = "tender" | "deal_line" | "plain";

/** Which main action the estimate page offers: a tender estimate has none (the BOQ takes it), one from a deal line prices that line, otherwise Create quote. */
export function estimateActionMode(a: { forTender?: boolean; dealLine?: DealLineLink | null }): EstimateActionMode {
  if (a.forTender) return "tender";
  return a.dealLine ? "deal_line" : "plain";
}

export function dealLineQuery(l: DealLineLink): string {
  return new URLSearchParams({ opportunity: l.opportunityId, deal_line: l.lineId, deal_line_no: String(l.no) }).toString();
}

export type PickedForLine = { ref: string | null; name: string; price: number; cost?: number | null };

/** The fields a line takes from an estimate; null when the estimate has no usable price. `withCost`: also carry the internal unit cost. */
export function estimateLineFields(line: { qty: string; description: string }, e: PickedForLine, withCost: boolean): { qty: string; rate: string; description: string; unit_cost?: string } | null {
  const priced = priceFromEstimate(e.price, line.qty);
  if (!priced) return null;
  const base = stripEstimateTag(line.description).trim() || e.name;
  const unitCost = withCost && e.cost != null && e.cost > 0 && e.price > 0 ? String(Math.round(Number(priced.rate) * (e.cost / e.price) * 100) / 100) : undefined;
  return { qty: priced.qty, rate: priced.rate, description: e.ref ? withEstimateTag(base, e.ref) : base, ...(unitCost ? { unit_cost: unitCost } : {}) };
}

type DealLineRow = {
  id: string; description: string; uom: string | null; qty: number | string; rate: number | string; discount_pct: number | string;
  product_id?: string | null; pricing_document_id?: string | null; rfq_line_id?: string | null;
  group_id?: string | null; group_label?: string | null; group_type?: string | null; break_of?: string | null; break_qty?: number | string | null;
  is_selected?: boolean | null; show_on_pdf?: boolean | null; unit_cost?: number | string | null;
};

/** The body of PUT /api/opportunities/[id]/lines with one line repriced and every other line sent back as saved. Null when the line is not on the deal. */
export function dealLinesPutBody(rows: DealLineRow[], lineId: string, e: PickedForLine): { lines: Record<string, unknown>[] } | null {
  const target = rows.find((r) => r.id === lineId);
  if (!target) return null;
  // A line with no cost yet reads null and still takes the estimate's cost; the key is only missing where the column does not exist.
  const withCost = target.unit_cost !== undefined;
  const fields = estimateLineFields({ qty: String(target.qty), description: target.description }, e, withCost);
  if (!fields) return null;
  return {
    lines: rows.map((l) => {
      const f = l.id === lineId ? fields : null;
      return {
        local_id: l.id, description: f?.description ?? l.description, uom: l.uom ?? "", qty: f?.qty ?? String(l.qty), rate: f?.rate ?? String(l.rate),
        discount_pct: String(l.discount_pct ?? 0),
        product_id: l.product_id || null, pricing_document_id: l.pricing_document_id || null, rfq_line_id: l.rfq_line_id || null,
        group_id: l.group_id || null, group_label: l.group_label || null, group_type: l.group_type || null,
        break_of: l.break_of || null, break_qty: l.break_qty != null && l.break_qty !== "" ? Number(l.break_qty) || null : null,
        is_selected: l.is_selected !== false, show_on_pdf: l.show_on_pdf !== false,
        ...(f?.unit_cost !== undefined ? { unit_cost: f.unit_cost } : l.unit_cost != null ? { unit_cost: String(l.unit_cost) } : {}),
      };
    }),
  };
}
