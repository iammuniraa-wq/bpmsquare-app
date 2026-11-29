import { describe, expect, it } from "vitest";
import { computeEstimate } from "@/lib/estimator/compute";
import { computePricedFromCatalogue, starterCatalogue } from "@/lib/estimator/starterCatalogue";
import { CONCRETE_WORKS_STARTER, EXCAVATION_STARTER } from "@/lib/estimator/starterTemplatesCivil";
import { PIPES_STARTERS } from "@/lib/estimator/starterTemplatesPipes";
import { WASTEWATER_PLANT_STARTER as WW } from "@/lib/estimator/starterTemplatesWastewater";
import { fillStillHolds, matchPart, partFill, partWords, sameMeasure, suggestOutput, type PartTemplate } from "./partFill";
import type { EstLine } from "./rules";

// Quantities from the BOQ line for a template that prices several parts (practice run 2026-11-29: A1005 soil replacement was built
// from the wastewater package with the template's own 2,500 m2, 4,500 m3 of backfill and 1,200 m3 of imported fill left in).

const tpl = (t: { inputs: unknown; rules: unknown }) => ({ inputs: t.inputs, rules: t.rules }) as unknown as PartTemplate;
const body = { geometry: WW.geometry, inputs: WW.inputs, rates: WW.rates, rules: WW.rules };
const qtyOf = (params: Record<string, unknown>, code: string) => {
  const r = computeEstimate(body, params);
  if (!r.ok) throw new Error(r.issues[0]?.message);
  return r.lines.find((l) => l.code === code)?.qty ?? 0;
};

describe("the part a BOQ line belongs to", () => {
  it("words: no numbers, no filler, singular, and -ing folded so Testing reads as test", () => {
    expect([...partWords("31 23 23 Soil replacement and fill")]).toEqual(["soil", "replacement", "fill"]);
    expect([...partWords("Water-tightness test, tanks")]).toEqual(["water", "tightness", "test", "tank"]);
    expect(partWords("Testing").has("test")).toBe(true);
  });

  it("units: m3 in any spelling is one measure, and EA, nr, no and each are all a count", () => {
    expect(sameMeasure("M3", "m³")).toBe(true);
    expect(sameMeasure("EA", "nr")).toBe(true);
    expect(sameMeasure("m2", "m3")).toBe(false);
    expect(sameMeasure("EA", "m")).toBe(false);
    expect(sameMeasure(null, "m")).toBe(false);
  });

  it("needs a word of the part's own name and a clear lead; otherwise nothing is suggested", () => {
    const parts = [{ name: "Supply", texts: ["HDPE pipe 110 mm"] }, { name: "Installation", texts: ["Laying crew"] }];
    expect(matchPart(parts, "Pipe installation")).toBe("Installation");
    expect(matchPart(parts, "HDPE pipe")).toBeNull();
    expect(matchPart([{ name: "Earthworks", texts: [] }, { name: "Concrete", texts: [] }], "Earthworks and concrete")).toBeNull();
    expect(matchPart(parts, "")).toBeNull();
  });
});

describe("the three demo lines, built from the wastewater plant civil package", () => {
  it("A1005 Soil replacement, 2,500 M3: the area is the volume over the depth, the depth is kept, backfill and imported fill go to 0", () => {
    const f = partFill(tpl(WW), { text: "Soil replacement", unit: "M3", qty: 2500 })!;
    expect(f.part).toBe("31 23 23 Soil replacement and fill");
    expect(f.params).toEqual({ repl_area_m2: 2500, backfill_m3: 0, import_fill_m3: 0 });
    expect(f.summary).toBe("Filled from the BOQ line for 31 23 23 Soil replacement and fill: Poor soil to replace, plan area 2,500 m² (2,500 M3 at 1 m replacement depth); Excavated soil put back (compacted) 0; Imported fill for backfill 0.");
    // The cost lines it is checked against come out as the BOQ quantity.
    expect(f.verify).toContain("rcp");
    expect(qtyOf(f.params, "rcp")).toBe(2500);
    expect(qtyOf(f.params, "bkf")).toBe(0);
    expect(qtyOf(f.params, "fill")).toBe(0);
    // The part then costs 171,000 before its share of the overhead.
    const r = computePricedFromCatalogue(body, f.params, starterCatalogue());
    expect(r.summary.by_group.find((g) => g.name === f.part)!.cost).toBe(171000);
  });

  it("another quantity: 14,200 M3 at the 1 m depth is 14,200 m2", () => {
    const f = partFill(tpl(WW), { text: "Soil replacement", unit: "m3", qty: 14200 })!;
    expect(f.params.repl_area_m2).toBe(14200);
    expect(qtyOf(f.params, "rcp")).toBe(14200);
  });

  it("C1005 HDPE membrane 2.0 mm, 4,000 M2: the liner area and the thickness the words state; nothing else is touched", () => {
    const f = partFill(tpl(WW), { text: "HDPE membrane 2.0 mm", unit: "M2", qty: 4000 })!;
    expect(f.part).toBe("HDPE membrane works");
    expect(f.params).toEqual({ hdpe_area_m2: 4000, hdpe_thk: "t20" });
    expect(partFill(tpl(WW), { text: "HDPE membrane 1.5 mm", unit: "M2", qty: 3210 })!.params).toEqual({ hdpe_area_m2: 3210, hdpe_thk: "t15" });
    expect(partFill(tpl(WW), { text: "HDPE membrane", unit: "M2", qty: 3210 })!.params).toEqual({ hdpe_area_m2: 3210 });
  });

  it("D1001 Water-tightness test, tanks, 8 EA: the number of tanks", () => {
    const f = partFill(tpl(WW), { text: "Water-tightness test, tanks", unit: "EA", qty: 8 })!;
    expect(f.part).toBe("Testing");
    expect(f.params).toEqual({ tanks_n: 8 });
    expect(f.verify).toEqual([]);
  });

  it("never zeroes a rate, a depth, a percentage or a per-unit value, and never sets a value outside an input's range", () => {
    for (const [text, unit, qty] of [["Soil replacement", "M3", 2500], ["HDPE membrane 2.0 mm", "M2", 4000], ["Water-tightness test, tanks", "EA", 8]] as const) {
      const f = partFill(tpl(WW), { text, unit, qty })!;
      for (const [k, v] of Object.entries(f.params)) {
        const i = WW.inputs.find((x) => x.key === k)!;
        if (v === 0) { expect(i.type).toBe("number"); expect(sameMeasure(i.unit, unit)).toBe(true); expect(i.min ?? 0).toBeLessThanOrEqual(0); }
      }
    }
    // 2,000,000 m2 is above the area's maximum of 1,000,000: nothing is filled.
    expect(partFill(tpl(WW), { text: "Soil replacement", unit: "M3", qty: 2000000 })).toBeNull();
  });
});

describe("when it is not clear, nothing is filled", () => {
  it("a line that reads like no part, or like two", () => {
    expect(partFill(tpl(WW), { text: "Mobilisation and site offices", unit: "LS", qty: 1 })).toBeNull();
    expect(partFill(tpl(WW), { text: "General item", unit: "M3", qty: 10 })).toBeNull();
  });

  it("a part whose driver cannot be told for the unit", () => {
    // Soil replacement priced per m2: the part has one area but the line is not a volume, and the area is the only m2 input, so it is taken.
    expect(partFill(tpl(WW), { text: "Soil replacement", unit: "M2", qty: 900 })?.params).toEqual({ repl_area_m2: 900 });
    // Soil replacement by the tonne: no input in that measure and it is not a volume.
    expect(partFill(tpl(WW), { text: "Soil replacement", unit: "T", qty: 900 })).toBeNull();
  });

  it("no quantity, no template, or a template with one part only (its own rules fill it, as before)", () => {
    expect(partFill(tpl(WW), { text: "Soil replacement", unit: "M3", qty: 0 })).toBeNull();
    expect(partFill(null, { text: "Soil replacement", unit: "M3", qty: 5 })).toBeNull();
    expect(partFill({ inputs: [], rules: [{ code: "a", group: "Only", description: "x", uom: "m", qty: "1" }] }, { text: "Only", unit: "m", qty: 5 })).toBeNull();
  });

  it("the single-purpose starters are not misread: their quantity is declared, and this rule adds nothing wrong", () => {
    // Excavation and backfill: "Excavation, all soils" belongs to the Excavation group and its one m3 input.
    expect(partFill(tpl(EXCAVATION_STARTER), { text: "Excavation, all soils", unit: "M3", qty: 8000 })?.params).toEqual({ exc_m3: 8000 });
    for (const t of [CONCRETE_WORKS_STARTER, ...PIPES_STARTERS]) {
      const f = partFill(tpl(t), { text: "Soil replacement", unit: "M3", qty: 100 });
      expect(f, t.name).toBeNull();
    }
  });
});

describe("the line that says what was filled is shown only while it is still true", () => {
  it("holds for the filled values, and stops once the person changes one", () => {
    const f = partFill(tpl(WW), { text: "Soil replacement", unit: "M3", qty: 2500 })!;
    expect(fillStillHolds(f, { repl_area_m2: 2500, backfill_m3: 0, import_fill_m3: 0, repl_depth_m: 1 })).toBe(true);
    expect(fillStillHolds(f, { repl_area_m2: 2500, backfill_m3: 100, import_fill_m3: 0 })).toBe(false);
    expect(fillStillHolds(f, {})).toBe(false);
    expect(fillStillHolds(f, null)).toBe(false);
  });
});

describe("the suggested part of a stored estimate (Price from estimate)", () => {
  const r = computePricedFromCatalogue(body, {}, starterCatalogue());
  const lines: EstLine[] = r.lines.map((l, i) => ({
    id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`, code: l.code, description: l.description, uom: l.uom, qty: l.qty, waste_pct: l.waste_pct,
    unit_cost: l.unit_cost, cost_total: l.cost_total, component: l.component, wbs_code: l.wbs_code, product_id: null, custom_data: { group: l.group }, updated_at: null,
  }));
  const group = (key: string | null) => lines.find((l) => key && l.wbs_code?.split(".")[0] === key.slice(4))?.custom_data?.group;

  it("is read from the estimate's own groups and cost lines, for each of the demo lines", () => {
    expect(group(suggestOutput(lines, "Soil replacement"))).toBe("31 23 23 Soil replacement and fill");
    expect(group(suggestOutput(lines, "HDPE membrane 2.0 mm"))).toBe("HDPE membrane works");
    expect(group(suggestOutput(lines, "Water-tightness test, tanks"))).toBe("Testing");
    // "Excavation, all soils" names the Excavation package and, with "soils", the soil replacement one: too close, so nothing is suggested.
    expect(suggestOutput(lines, "Excavation, all soils")).toBeNull();
    expect(group(suggestOutput(lines, "Bulk excavation"))).toBe("31 23 16 Excavation");
  });

  it("suggests nothing for a line that reads like no part, for the overhead, or for an estimate with one part", () => {
    expect(suggestOutput(lines, "Mobilisation")).toBeNull();
    expect(suggestOutput(lines, "Overhead")).toBeNull();
    expect(suggestOutput(lines.filter((l) => l.wbs_code?.startsWith("1.")), "Excavation")).toBeNull();
  });
});
