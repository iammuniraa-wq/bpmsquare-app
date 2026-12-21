import { describe, expect, it } from "vitest";
import { computeEstimate } from "@/lib/estimator/compute";
import { validateTemplate } from "@/lib/estimator/template";
import { buildQuoteLines } from "@/lib/estimator/quoteLines";
import { toQuoteSource } from "@/lib/estimator/preview";
import { measuresOf, isBasisLine } from "@/lib/estimator/basis";
import { layoutGeneric } from "@/lib/estimator/geometry";
import { resolveVisualMapping, inferVolumeKey, visualValues } from "@/lib/estimator/visual";
import { buildLevers, defsForLever, runScenarios, cheapestSound } from "@/lib/estimator/scenarios";
import pcbs from "@/extensions/pcbs";
import base from "@/extensions/_base";
import { PCBS_HOLLOW_CORE_STARTER as HC } from "./hollowCore";
import { PCBS_ELEMENTS_STARTER as EL } from "./elements";
import { HC_THICKNESS, HC_LOAD_CLASSES } from "./tables";

const body = (t: typeof HC) => ({ geometry: t.geometry, inputs: t.inputs, rates: t.rates, rules: t.rules, drawing_map: t.drawing_map, visual: t.visual });
const hc = (params: Record<string, unknown> = {}, margin = 15) => {
  const r = computeEstimate(body(HC), params, { margin_pct: margin, vat_pct: 15 });
  if (!r.ok) throw new Error(r.issues.map((i) => i.message).join("; "));
  return r;
};
const el = (params: Record<string, unknown> = {}, margin = 15) => {
  const r = computeEstimate(body(EL), params, { margin_pct: margin, vat_pct: 15 });
  if (!r.ok) throw new Error(r.issues.map((i) => i.message).join("; "));
  return r;
};
const qty = (lines: { code: string; qty: number }[], code: string) => lines.find((l) => l.code === code)?.qty ?? 0;

describe("the extension", () => {
  it("offers the two PCBS templates, and the base extension offers none", () => {
    expect(pcbs.estimateStarters?.().map((s) => s.name)).toEqual([HC.name, EL.name]);
    expect(base.estimateStarters?.()).toEqual([]);
  });
  it("both templates validate with no issues", () => {
    for (const t of [HC, EL]) {
      const v = validateTemplate(body(t));
      expect(v.issues, t.name).toEqual([]);
      expect(v.ok).toBe(true);
    }
  });
});

describe("hollow-core slab estimate", () => {
  it("works the slabs, area, concrete, strands and loads out from the defaults", () => {
    const r = hc();
    // 1200 m2 at 7.2 x 1.2 m = 139 slabs of 8.64 m2
    expect(qty(r.lines, "n_slabs")).toBe(139);
    expect(qty(r.lines, "a_slabs")).toBeCloseTo(1200.96, 2);
    // 265 mm: 0.150 m3/m2
    expect(qty(r.lines, "v_conc")).toBeCloseTo(180.144, 2);
    // 6 strands at load class 1, x 1.3 for class 2 = 7.8, rounded up to 8
    expect(qty(r.lines, "strands")).toBe(8);
    expect(qty(r.lines, "w_total")).toBeCloseTo(450.36, 1);
    // 3.24 t a slab: 7 by weight (the trailer would take 16); 139 / 7 = 20 loads
    expect(qty(r.lines, "loads")).toBe(20);
    expect(qty(r.lines, "crn")).toBe(5);
  });
  it("prices every line, with no catalogue", () => {
    const r = hc();
    expect(r.complete).toBe(true);
    expect(r.unpriced).toEqual([]);
    expect(r.summary.cost_total).toBeGreaterThan(0);
    expect(r.lines.every((l) => l.cost_kind === "rate" && l.rate_key)).toBe(true);
  });
  it("lists the quantities and checks without cost, and keeps them off the quote", () => {
    const r = hc({ hc_thk: "t150" });
    const basis = r.lines.filter(isBasisLine);
    expect(basis.length).toBeGreaterThan(4);
    expect(basis.every((l) => l.cost_total === 0)).toBe(true);
    const q = buildQuoteLines(r.lines.map(toQuoteSource), { granularity: "group", margin_pct: 15 });
    expect(q.ok).toBe(true);
    if (q.ok) {
      expect(q.lines.map((l) => l.description)).not.toContain("Basis");
      expect(q.lines.map((l) => l.description)).not.toContain("Checks");
      expect(q.lines.reduce((a, l) => a + l.amount, 0)).toBe(q.price);
    }
  });
  it("warns when the span is beyond the indicative table, and not otherwise", () => {
    expect(hc({ hc_thk: "t265" }).lines.some((l) => l.code === "chk_span")).toBe(false);
    expect(hc({ hc_thk: "t150" }).lines.some((l) => l.code === "chk_span")).toBe(true);
    // 265 mm at load class 3: 10 x 0.78 = 7.8 m, so 8.4 m is over
    expect(hc({ hc_thk: "t265", hc_load: "lc3", hc_span_m: 8.4 }).lines.some((l) => l.code === "chk_span")).toBe(true);
    expect(hc({ hc_span_m: 14 }).lines.some((l) => l.code === "chk_truck")).toBe(true);
  });
  it("takes a slab count in place of the area, and half the strands for a 0.6 m slab", () => {
    expect(qty(hc({ hc_slabs_n: 10 }).lines, "n_slabs")).toBe(10);
    expect(qty(hc({ hc_module: "w06" }).lines, "strands")).toBe(4);
  });
  it("reads every table cell: each thickness and load class gives its own strand count", () => {
    for (const t of HC_THICKNESS) {
      for (const l of HC_LOAD_CLASSES) {
        const r = hc({ hc_thk: `t${t.mm}`, hc_load: l.key });
        expect(qty(r.lines, "strands"), `${t.mm} ${l.key}`).toBe(Math.ceil(t.strands * l.strandFactor));
        expect(qty(r.lines, "v_conc") / qty(r.lines, "a_slabs"), `${t.mm} concrete`).toBeCloseTo(t.conc, 3);
      }
    }
  });
  it("leaves topping out when there is none", () => {
    const r = hc({ hc_topping_mm: 0 });
    expect(r.lines.some((l) => l.code === "top" || l.code === "mesh")).toBe(false);
  });
  it("draws a picture from its inputs", () => {
    const params = { hc_area_m2: 1200, hc_span_m: 7.2 };
    const model = layoutGeneric({ values: params, mapping: resolveVisualMapping(HC.visual, HC.inputs), volumeKey: inferVolumeKey(HC.inputs), lines: [] });
    expect(model.pieces.length).toBeGreaterThan(0);
  });
  it("is drawn as real hollow-core slabs: the chosen width and thickness, the cores, the beams and the topping", () => {
    const params = { hc_area_m2: 60, hc_span_m: 6, hc_module: "w12", hc_thk: "t265", hc_slabs_n: 0, hc_topping_mm: 50 };
    const mapping = resolveVisualMapping(HC.visual, HC.inputs);
    expect(mapping).toEqual({ length: "hc_span_m", width: "hc_module", height: "hc_thk", count: "hc_slabs_n", area: "hc_area_m2", topping: "hc_topping_mm" });
    const model = layoutGeneric({ values: visualValues(mapping, HC.inputs, params), mapping, form: HC.visual?.form, lines: [] });
    const slabs = model.pieces.filter((p) => p.code === "HC");
    // Same count as the n_slabs rule: ceil(60 / (6 x 1.2)) = 9.
    expect(slabs).toHaveLength(Math.ceil(60 / 7.2));
    expect(slabs[0].dims.h).toBeCloseTo(0.265, 6);
    expect(slabs[0].dims.w).toBeCloseTo(6, 6);
    expect(slabs[0].cores?.n).toBe(6);
    expect(model.pieces.filter((p) => p.code === "BM")).toHaveLength(2);
    expect(model.pieces.find((p) => p.code === "TP")?.dims.h).toBeCloseTo(0.05, 6);
    const narrow = layoutGeneric({ values: visualValues(mapping, HC.inputs, { ...params, hc_module: "w06", hc_slabs_n: 5 }), mapping, form: "hollow_core" });
    expect(narrow.pieces.filter((p) => p.code === "HC")).toHaveLength(5);
    expect(narrow.pieces.find((p) => p.code === "HC")?.cores?.n).toBe(3);
  });
  it("keeps its picture settings through the validator", () => {
    const v = validateTemplate(body(HC));
    expect(v.ok, JSON.stringify(v.issues)).toBe(true);
    expect(v.template?.visual).toEqual(HC.visual);
  });
  it("gives the headline measures", () => {
    const m = measuresOf(hc().lines);
    expect(m.area_m2).toBeCloseTo(1200.96, 2);
    expect(m.volume_m3).toBeCloseTo(180.144, 2);
    expect(m.count).toBe(139);
  });
});

describe("precast elements estimate", () => {
  it("adds the volumes of the families that have elements", () => {
    const r = el();
    // 20 wall panels 6 x 3 x 0.2, 12 columns 4 x 0.4 x 0.4, 16 beams 6 x 0.3 x 0.5
    expect(qty(r.lines, "v_total")).toBeCloseTo(72 + 7.68 + 14.4, 3);
    expect(qty(r.lines, "n_el")).toBe(48);
  });
  it("applies the BCC consumption per m3", () => {
    const r = el();
    const v = qty(r.lines, "v_total");
    expect(qty(r.lines, "sand")).toBeCloseTo(v * 0.697, 2);
    expect(qty(r.lines, "cem")).toBeCloseTo(v * 0.395, 2);
    expect(qty(r.lines, "msi")).toBeCloseTo(v * 0.025, 2);
    expect(qty(r.lines, "hyp")).toBeCloseTo(v * 5, 2);
    expect(qty(r.lines, "flo")).toBeCloseTo(v * 4, 2);
    expect(qty(r.lines, "lab")).toBeCloseTo(v * 20, 2);
  });
  it("splits grey and white cement by the white share", () => {
    const r = el({ white_pct: 25 });
    const v = qty(r.lines, "v_total");
    expect(qty(r.lines, "cem")).toBeCloseTo(v * 0.75 * 0.395, 2);
    expect(qty(r.lines, "wcem")).toBeCloseTo(v * 0.25 * 0.4, 2);
    expect(el().lines.some((l) => l.code === "wcem")).toBe(false);
  });
  it("prices stairs and double tees when they are asked for", () => {
    const r = el({ stair_n: 10, tee_n: 6 });
    expect(qty(r.lines, "vol_stair")).toBeCloseTo(10 * 3 * 1.2 * 0.28, 3);
    expect(qty(r.lines, "vol_tee")).toBeCloseTo(6 * 12 * 2.4 * 0.15, 3);
    expect(r.complete).toBe(true);
  });
  it("amortises moulds over their repetitions, at the price of more days", () => {
    const few = el({ mould_reps: 4 });
    const many = el({ mould_reps: 48 });
    expect(many.lines.find((l) => l.code === "mld")!.cost_total!).toBeLessThan(few.lines.find((l) => l.code === "mld")!.cost_total!);
    expect(qty(many.lines, "days")).toBeGreaterThan(qty(few.lines, "days"));
  });
  it("quotes by group and the sum of the lines is the price", () => {
    const r = el();
    const q = buildQuoteLines(r.lines.map(toQuoteSource), { granularity: "group", margin_pct: 15 });
    expect(q.ok).toBe(true);
    if (q.ok) expect(q.lines.reduce((a, l) => a + l.amount, 0)).toBe(q.price);
  });
});

describe("scenarios on the PCBS slab estimate", () => {
  const baseOf = () => ({ template: body(HC), params: { hc_thk: "t265" }, margin_pct: 15, vat_pct: 15 });
  it("compares the slab thicknesses for the same span and load, and recommends the cheapest sound one", () => {
    const b = baseOf();
    const lever = buildLevers(b.template, b.params, 15).find((l) => l.id === "input:hc_thk")!;
    const defs = defsForLever(lever, lever.values.map((v) => v.value), b.params, 15);
    const res = runScenarios(b, defs);
    expect(res[0].id).toBe("current");
    const t = (key: string) => res.find((r) => r.id === `input:hc_thk=${key}`)!;
    // 150 and 200 mm are over their span limit at 7.2 m and load class 2
    for (const k of ["t150", "t200"]) { const r = t(k); expect(r.ok && r.checks.length).toBeGreaterThan(0); }
    expect(cheapestSound(res)?.id).toBe("current");
  });
  it("shows a dearer grey cement price raising the cost, and the same scenario twice agreeing", () => {
    const b = baseOf();
    const lever = buildLevers(b.template, b.params, 15).find((l) => l.id === "rate:cement_cost_t")!;
    const res = runScenarios(b, defsForLever(lever, [10], b.params, 15));
    const [cur, up] = res;
    if (!cur.ok || !up.ok) throw new Error("scenario failed");
    expect(up.cost).toBeGreaterThan(cur.cost);
    expect(runScenarios(b, defsForLever(lever, [10], b.params, 15))).toEqual(res);
  });
});

describe("the scenario levers of the PCBS templates", () => {
  it("offer the rates that swing the price (those with a range), not every consumption figure or table cell", () => {
    for (const t of [HC, EL]) {
      const ids = buildLevers(t, {}, 15).filter((l) => l.kind === "rate").map((l) => l.key);
      expect(ids).toContain("cement_cost_t");
      expect(ids).not.toContain("mix_cement_t_m3");
      expect(ids).not.toContain("hc_conc_265");
      expect(ids.length).toBeLessThan(20);
    }
  });
});

describe("costs as D365 charges them (UAT, 2026-12-21)", () => {
  const rateOf = (t: typeof HC, key: string) => t.rates.find((r) => r.key === key)!.value;
  it("charges labour, indirect labour and plant overhead per route hour: 40.49 per hour", () => {
    expect(rateOf(EL, "labour_rate_hr") + rateOf(EL, "indirect_rate_hr") + rateOf(EL, "plant_overhead_rate_hr")).toBeCloseTo(40.49, 2);
  });
  it("gives D365's conversion cost for panel order 190506: 2.15 m3, 43 hours, 780.02 labour and 961.05 overhead", () => {
    const r = el({ wall_n: 1, wall_l: 2.15, wall_w: 1, wall_t: 1, col_n: 0, beam_n: 0 });
    expect(qty(r.lines, "lab")).toBeCloseTo(43, 6);
    const cost = (code: string) => r.lines.find((l) => l.code === code)!.cost_total!;
    expect(cost("lab")).toBeCloseTo(780.02, 2);
    expect(cost("ind") + cost("ovh")).toBeCloseTo(961.05, 2);
  });
  it("puts boundary wall columns at 27 and beams and footings at 31 route hours per m3", () => {
    const one = { wall_n: 0, col_n: 1, col_l: 1, col_w: 1, col_t: 1, beam_n: 1, beam_l: 1, beam_w: 1, beam_t: 1 };
    expect(qty(el(one).lines, "lab")).toBeCloseTo(40, 6);
    expect(qty(el({ ...one, bw_use: "boundary" }).lines, "lab")).toBeCloseTo(58, 6);
  });
  it("puts hollow core at 0.218 route hours per m2 of slab, not 20 per m3", () => {
    const r = hc();
    expect(qty(r.lines, "lab")).toBeCloseTo(qty(r.lines, "a_slabs") * 0.218, 2);
  });
  it("prices every material from its D365 item", () => {
    for (const k of ["sand_cost_t", "agg38_cost_t", "agg34_cost_t", "cement_cost_t", "strand_cost_kg", "rebar_cost_kg", "hyperplast_cost_l"]) {
      expect(EL.rates.find((r) => r.key === k)?.product_sku, k).toMatch(/^0\d{9}$/);
    }
  });
});
