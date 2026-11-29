import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { tipTextProblems } from "@/lib/infoTip";
import type { EstimatesState } from "@/lib/tender/estimates/server";
import type { EstimateTenderContext } from "@/lib/tender/estimates/context";
import { ESTIMATE_TIPS } from "@/lib/tender/estimates/tips";
import { COST_FOR_BOQ_TIP, TENDER_MARGIN_TEXT } from "@/lib/estimator/tenderEstimate";

// 2026-11-29: the part picker in plain words (Whole estimate, Work package, Cost item), the suggested part marked and first, and the
// one line on the estimate page that says what was filled from the BOQ line.

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, refresh: () => {}, replace: () => {} }),
  useSearchParams: () => new URLSearchParams(""),
  usePathname: () => "/pipeline/x",
}));

import { LineEstimates, PART_KIND } from "./BoqEstimates";
import TenderEstimateStrip from "./TenderEstimateStrip";

const clean = (h: string) => h.replace(/<!-- -->/g, "");
const noop = () => {};
const OPP = "cccccccc-cccc-4ccc-8ccc-ccccccccccc2";
const EST = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeee01";
const state: EstimatesState = {
  pending: false, links: [], today: "2026-11-29", valid_days: 180, bid_locked: false, stage: "estimating",
  estimates: [{ id: EST, ref: "EST-0005", name: "Plant civil", status: "draft", template_id: "t", template_name: "Civil package", currency: "SAR", margin_pct: 0, cost_total: 100, price: 100, standard_quote_id: null, opportunity_id: OPP, created_at: "2026-11-29T08:00:00Z", updated_at: "2026-11-29T08:00:00Z", line_count: 3, missing_count: 0, stale_links: 0, linked_boq_lines: 0 }],
};
const out = (o: Record<string, unknown>) => ({ qty: null, unit: null, lines: 1, unpriced: 0, per_unit_line: null, reason: null, ...o });
const picker = () => clean(renderToString(createElement(LineEstimates, {
  opportunityId: OPP, base: `/api/opportunities/${OPP}/tender/estimates`, state, canEdit: true, markup: 15, onChanged: noop, onError: noop, onNotice: noop,
  line: { id: "b1", item_no: "A1005", description: "Soil replacement", qty: 2500, uom: "M3", priced: false },
  initialOpen: "price",
  initialOutputs: {
    estimate: { id: EST, ref: "EST-0005", name: "Plant civil" }, boq: { id: "b1", qty: 2500, uom: "M3" },
    outputs: [
      out({ key: "wbs:2", kind: "wbs", label: "2 · 31 23 23 Soil replacement and fill", cost: 188100, per_unit_total: 75.24, suggested: true }),
      out({ key: "total", kind: "total", label: "Whole estimate", cost: 3429814.85, per_unit_total: 1371.9259 }),
      out({ key: "wbs:1", kind: "wbs", label: "1 · 31 23 16 Excavation", cost: 51000, per_unit_total: 20.4 }),
      out({ key: "line:x", kind: "line", label: "Placing and compacting replacement fill (labour and plant)", cost: 49500, qty: 2500, unit: "m3", per_unit_total: 19.8, per_unit_line: 19.8 }),
    ] as never,
  },
})));

describe("the part picker", () => {
  it("names the three kinds in plain words; the stored kinds do not change", () => {
    expect(PART_KIND).toEqual({ total: "Whole estimate", wbs: "Work package", line: "Cost item" });
    const html = picker();
    expect(html).toContain(">Work package</b>");
    expect(html).toContain(">Cost item</b>");
    expect(html).toContain(">Whole estimate</b>");
    for (const old of [">Total</b>", ">WBS</b>", ">Line</b>"]) expect(html, old).not.toContain(old);
    // "Whole estimate" is said once on its row, not twice.
    expect(html.match(/Whole estimate/g)!.length).toBe(1);
  });

  it("marks the suggested part, lists it first, and it is still only a button: nothing is applied until it is clicked", () => {
    const html = picker();
    const rows = [...html.matchAll(/<button type="button" data-guide="boq\.estimate\.output"[^>]*>(.*?)<\/button>/g)].map((m) => m[1]);
    expect(rows).toHaveLength(4);
    expect(rows[0]).toContain("Soil replacement and fill");
    expect(rows[0]).toContain("Suggested for this line");
    expect(rows[0]).toContain("75.24 per M3");
    expect(html.match(/Suggested for this line/g)!.length).toBe(1);
    expect(html.match(/data-guide="boq\.estimate\.suggested"/g)!.length).toBe(1);
  });

  it("the words behind the i say work package and cost item, within the limit", () => {
    expect(ESTIMATE_TIPS.priceFromEstimate).toContain("a work package or a single cost item");
    for (const t of [ESTIMATE_TIPS.priceFromEstimate, ESTIMATE_TIPS.buildUp, ESTIMATE_TIPS.rowCost, ESTIMATE_TIPS.costForBoq, COST_FOR_BOQ_TIP, TENDER_MARGIN_TEXT]) expect(tipTextProblems(t), t).toEqual([]);
  });

});

describe("the strip on the estimate page, for a build-up on a several-part template", () => {
  const ctx = (over: Partial<EstimateTenderContext["links"][number]>): EstimateTenderContext => ({
    deal: { id: OPP, ref: "OPP-0014", title: "Wastewater tender", stage: "estimating" }, bid_locked: false, missing: [], origin_label: "x", valid_days: 180, rfq_enabled: true, locked: false, cost: 100,
    links: [{ link_id: "l1", boq_id: "b1", item_no: "A1005", item: "A1005 Soil replacement", qty: 2500, uom: "M3", waiting: true, stale: false, needs_review: false, review_note: null, output_label: "Whole estimate", several_parts: true, ...over }],
  });
  const strip = (c: EstimateTenderContext) => clean(renderToString(createElement(TenderEstimateStrip, { ctx: c, estimateId: EST, canEdit: true })));

  it("says in one line what was filled from the BOQ line, and which part is suggested; there is still no Apply of the whole", () => {
    const html = strip(ctx({ filled: "Filled from the BOQ line for 31 23 23 Soil replacement and fill: Poor soil to replace, plan area 2,500 m² (2,500 M3 at 1 m replacement depth); Imported fill for backfill 0.", suggested_part: "2 · 31 23 23 Soil replacement and fill" }));
    expect(html).toContain('data-guide="tender.estimate.filled"');
    expect(html).toContain("Poor soil to replace, plan area 2,500");
    expect(html).toContain("Suggested: 2 · 31 23 23 Soil replacement and fill.");
    expect(html).not.toContain("Apply to BOQ line");
    expect(html).toContain('data-guide="tender.estimate.pick_part"');
    expect(html).not.toContain('data-guide="tender.estimate.not_filled"');
  });

  it("when nothing could be filled it says so, with the quantity to set, and keeps the warning", () => {
    const html = strip(ctx({ filled: null, suggested_part: null }));
    expect(html).toContain('data-guide="tender.estimate.not_filled"');
    expect(html).toContain("2500 M3");
    expect(html).toContain("pick the part that prices this line");
    expect(html).not.toContain('data-guide="tender.estimate.filled"');
  });
});
