import { describe, expect, it } from "vitest";
import { computePricedFromCatalogue, starterCatalogue } from "@/lib/estimator/starterCatalogue";
import type { CatalogueStarter } from "@/lib/estimator/starterTemplatesTiles";
import { EXCAVATION_STARTER } from "@/lib/estimator/starterTemplatesCivil";
import { WASTEWATER_PLANT_STARTER } from "@/lib/estimator/starterTemplatesWastewater";
import { budgetPartsForBoqLine } from "./budgetParts";
import { proposeByMatch } from "./allocate";
import {
  allocationSummary, costPerUnit, isOverheadOnCost, listOutputs, loadedCosts, outputCost, OVERHEAD_SHARED_TEXT, priceableParts, rateFromCost, round2,
  type EstLine,
} from "./rules";

// A part of an estimate carries its share of the estimate's overhead (owner decision 2026-11-29). The figures are worked from the
// starter templates and their illustrative catalogue, the same computation the estimate screen runs.

const ITEMS = starterCatalogue();
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function starterLines(t: CatalogueStarter, params: Record<string, unknown> = {}): EstLine[] {
  const r = computePricedFromCatalogue({ geometry: t.geometry, inputs: t.inputs, rates: t.rates, rules: t.rules }, params, ITEMS);
  return r.lines.map((l, i) => ({
    id: uuid(i + 1), code: l.code, description: l.description, uom: l.uom, qty: l.qty, waste_pct: l.waste_pct, unit_cost: l.unit_cost, cost_total: l.cost_total,
    component: l.component, wbs_code: l.wbs_code, product_id: null, custom_data: { group: l.group }, updated_at: "2026-11-29T00:00:00Z",
  }));
}
const sum = (xs: readonly number[]) => Math.round(xs.reduce((s, x) => s + Math.round(x * 100), 0)) / 100;
const part = (lines: readonly EstLine[], name: string) => listOutputs(lines).find((o) => o.kind === "wbs" && o.label.includes(name))!;
const priced = (cost: number, qty: number, markup = 15) => {
  const pu = costPerUnit({ basis: "total", out: { key: "x", kind: "wbs", label: "x", cost, qty: null, unit: null, lines: 1, unpriced: 0 }, boqQty: qty, sharePct: 100 });
  if (!pu.ok) throw new Error(pu.reason);
  const rate = rateFromCost(pu.perUnit, markup);
  return { perUnit: pu.perUnit, rate, amount: round2(qty * rate) };
};

const EXC = starterLines(EXCAVATION_STARTER, { exc_m3: 8000 });
const WW = starterLines(WASTEWATER_PLANT_STARTER);
const WW_SOIL = starterLines(WASTEWATER_PLANT_STARTER, { backfill_m3: 0, import_fill_m3: 0 });

describe("which line is the overhead", () => {
  it("is read from the stored line: cost category overhead, measured in cost; never from its name", () => {
    expect(isOverheadOnCost({ component: "overhead", uom: "cost" })).toBe(true);
    expect(isOverheadOnCost({ component: "overhead", uom: " Cost " })).toBe(true);
    expect(isOverheadOnCost({ component: "overhead", uom: "h" })).toBe(false);
    expect(isOverheadOnCost({ component: "other", uom: "cost" })).toBe(false);
    expect(EXC.filter(isOverheadOnCost).map((l) => l.code)).toEqual(["ovh"]);
    expect(WW.filter(isOverheadOnCost).map((l) => l.code)).toEqual(["ovh"]);
  });
});

describe("all the parts together are the whole estimate", () => {
  for (const [name, lines] of [["excavation", EXC], ["wastewater", WW], ["wastewater, soil only", WW_SOIL]] as const) {
    it(`${name}: work packages add up to the whole, and so do the cost items, to the cent`, () => {
      const outs = listOutputs(lines);
      const whole = outs.find((o) => o.kind === "total")!.cost;
      expect(whole).toBe(sum(lines.map((l) => l.cost_total ?? 0)));
      expect(sum(outs.filter((o) => o.kind === "wbs").map((o) => o.cost))).toBe(whole);
      expect(sum(outs.filter((o) => o.kind === "line").map((o) => o.cost))).toBe(whole);
      // The overhead is inside the parts, so it is not a part of its own.
      expect(outs.some((o) => /overhead/i.test(o.label))).toBe(false);
      expect(sum(outs.filter((o) => o.kind === "wbs").map((o) => o.overhead ?? 0))).toBe(loadedCosts(lines).overhead);
    });
  }

  it("the whole estimate is what it always was (the practice figure: 192,084)", () => {
    expect(outputCost({ kind: "total" }, EXC)!.cost).toBe(192084.07);
    expect(priced(192084.07, 8000)).toEqual({ perUnit: 24.0105, rate: 27.61, amount: 220880 });
  });

  it("the overhead group and the overhead line cannot price a line, and say why", () => {
    const ovh = WW.find(isOverheadOnCost)!;
    const group = outputCost({ kind: "wbs", code: ovh.wbs_code!.split(".")[0] }, WW)!;
    expect(group).toMatchObject({ cost: 0, overhead_only: true });
    expect(costPerUnit({ basis: "total", out: group, boqQty: 10, sharePct: 100 })).toEqual({ ok: false, reason: OVERHEAD_SHARED_TEXT });
    const single = outputCost({ kind: "line", id: ovh.id }, WW)!;
    expect(costPerUnit({ basis: "per_unit", out: single, boqQty: 10, sharePct: 100 })).toEqual({ ok: false, reason: OVERHEAD_SHARED_TEXT });
    expect(priceableParts(WW)).toBe(11);
  });

  it("an estimate with no overhead line, or with nothing but overhead, is left exactly as it was", () => {
    const plain = EXC.filter((l) => !isOverheadOnCost(l));
    expect(loadedCosts(plain).spread).toBe(false);
    expect(part(plain, "Excavation").cost).toBe(46400);
    const only = EXC.filter(isOverheadOnCost);
    expect(loadedCosts(only).spread).toBe(false);
    expect(listOutputs(only).filter((o) => o.kind !== "total").every((o) => o.cost > 0)).toBe(true);
  });

  it("rounding: three equal lines and overhead that does not divide", () => {
    const l = (n: number, o: Partial<EstLine>): EstLine => ({ id: uuid(n), code: null, description: `L${n}`, uom: "m", qty: 1, waste_pct: 0, unit_cost: 1, cost_total: 33.33, component: "materials", wbs_code: `${n}.1`, product_id: null, custom_data: null, updated_at: null, ...o });
    const lines = [l(1, {}), l(2, {}), l(3, {}), l(4, { component: "overhead", uom: "cost", cost_total: 10 })];
    const costs = [1, 2, 3].map((n) => outputCost({ kind: "wbs", code: String(n) }, lines)!.cost);
    expect(costs).toEqual([36.67, 36.66, 36.66]);
    expect(sum(costs)).toBe(109.99);
  });
});

describe("the demo figures (illustrative catalogue and rates, 15 percent markup on the BOQ line)", () => {
  it("A1005 soil replacement 2,500 m3, backfill and imported fill at 0: 171,000 becomes 188,100", () => {
    const p = part(WW_SOIL, "Soil replacement");
    expect(round2(p.cost - (p.overhead ?? 0))).toBe(171000);
    expect(p.cost).toBe(188100);
    expect(priced(171000, 2500)).toEqual({ perUnit: 68.4, rate: 78.66, amount: 196650 });
    expect(priced(p.cost, 2500)).toEqual({ perUnit: 75.24, rate: 86.53, amount: 216325 });
  });

  it("A1005 with the starting backfill and imported fill left in: 312,480 becomes 343,728", () => {
    const p = part(WW, "Soil replacement");
    expect(round2(p.cost - (p.overhead ?? 0))).toBe(312480);
    expect(p.cost).toBe(343728);
  });

  it("C1005 HDPE membrane 4,000 m2: 35.405 per m2 becomes 38.9455", () => {
    const p = part(WW, "HDPE");
    expect(round2(p.cost - (p.overhead ?? 0))).toBe(141620);
    expect(p.cost).toBe(155782);
    expect(priced(141620, 4000)).toEqual({ perUnit: 35.405, rate: 40.72, amount: 162880 });
    expect(priced(p.cost, 4000)).toEqual({ perUnit: 38.9455, rate: 44.79, amount: 179160 });
  });

  it("D1001 water-tightness test, 8 tanks: the Testing package with its overhead", () => {
    const p = part(WW, "Testing");
    const before = round2(p.cost - (p.overhead ?? 0));
    expect(before).toBe(28400);
    expect(p.cost).toBe(31240);
    expect(priced(before, 8)).toEqual({ perUnit: 3550, rate: 4082.5, amount: 32660 });
    expect(priced(p.cost, 8)).toEqual({ perUnit: 3905, rate: 4490.75, amount: 35926 });
  });
});

describe("everything that reads a part's cost reads the same one", () => {
  it("the budget of a line priced from a part is the part's cost: its own lines and one overhead line", () => {
    const p = part(WW_SOIL, "Soil replacement");
    const b = budgetPartsForBoqLine({
      boqQty: 2500, boq: { item_no: "A1005", description: "Soil replacement", unit: "M3", cost_code: null },
      links: [{ link: { output: p.key, basis: "total", share_pct: 100, estimate_ref: "EST-0005", changed_since: false }, estimate: { ref: "EST-0005", lines: WW_SOIL } }],
    });
    expect(b.amount).toBe(188100);
    expect(b.lines.filter((x) => /Overhead/.test(x.description))).toHaveLength(1);
    expect(b.lines.find((x) => /Overhead/.test(x.description))).toMatchObject({ resource_code: "51", qty: 1, unit_cost: 17100, cost_known: true });
  });

  it("half a part takes half its overhead; the whole estimate lists the overhead line once; the overhead group alone gives a warning, no money", () => {
    const p = part(WW_SOIL, "Soil replacement");
    const link = (output: string, share_pct: number) => ({ link: { output, basis: "total" as const, share_pct, estimate_ref: "EST-0005", changed_since: false }, estimate: { ref: "EST-0005", lines: WW_SOIL } });
    const boq = { item_no: "1", description: "x", unit: "M3", cost_code: null };
    expect(budgetPartsForBoqLine({ boqQty: 1, boq, links: [link(p.key, 50)] }).amount).toBe(94050);
    const whole = budgetPartsForBoqLine({ boqQty: 1, boq, links: [link("total", 100)] });
    expect(Math.abs(whole.amount - outputCost({ kind: "total" }, WW_SOIL)!.cost)).toBeLessThan(1);
    expect(whole.lines.filter((x) => /overhead/i.test(x.description))).toHaveLength(1);
    const ovh = WW_SOIL.find(isOverheadOnCost)!;
    const alone = budgetPartsForBoqLine({ boqQty: 1, boq, links: [link(`wbs:${ovh.wbs_code!.split(".")[0]}`, 100)] });
    expect(alone.lines).toEqual([]);
    expect(alone.warnings[0]).toContain(OVERHEAD_SHARED_TEXT);
  });

  it("a cost item priced per unit carries its overhead too", () => {
    const fill = WW_SOIL.find((l) => l.code === "rcp")!;
    const out = outputCost({ kind: "line", id: fill.id }, WW_SOIL)!;
    expect(out.cost).toBe(49500);
    expect(costPerUnit({ basis: "per_unit", out, boqQty: 2500, sharePct: 100 })).toEqual({ ok: true, perUnit: 19.8 });
    const b = budgetPartsForBoqLine({
      boqQty: 2500, boq: { item_no: "A1005", description: "x", unit: "M3", cost_code: null },
      links: [{ link: { output: out.key, basis: "per_unit", share_pct: 100, estimate_ref: "EST-0005", changed_since: false }, estimate: { ref: "EST-0005", lines: WW_SOIL } }],
    });
    expect(b.amount).toBe(49500);
  });

  it("the allocation summary counts the estimate once and has nothing left when every part is given out", () => {
    const outs = listOutputs(WW).map((o) => ({ key: o.key, label: o.label, cost: o.cost }));
    const links = outs.filter((o) => o.key.startsWith("wbs:")).map((o, i) => ({ boq_line_id: `b${i}`, output: o.key, basis: "total" as const, share_pct: 100 }));
    const s = allocationSummary(outs, links);
    expect(s.total_cost).toBe(outputCost({ kind: "total" }, WW)!.cost);
    expect(s.unallocated_cost).toBe(0);
  });

  it("matching BOQ lines to cost items never proposes the overhead line", () => {
    const rows = proposeByMatch({ boq: [{ id: "b1", item_no: "1", row_no: 1, description: "Overhead", uom: "cost", qty: 1, cost_code: null, amount: 0 }], lines: WW, by: "quantity", existing: [] });
    expect(rows).toEqual([]);
  });
});
