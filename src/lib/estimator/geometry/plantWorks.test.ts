import { describe, expect, it } from "vitest";
import { hasPlantWorks, linerLayout, plantWorks, tankLayout } from "./plantWorks";
import { pictureFor } from "@/components/estimator/workspace/picture";
import { changedPart, fitDistance, labelShown, partView, placeRects } from "@/components/estimator/viewer/liveScene";
import { partForText } from "./earthworks";
import { WASTEWATER_PLANT_STARTER } from "../starterTemplatesWastewater";
import { EXCAVATION_STARTER } from "../starterTemplatesCivil";

const T = WASTEWATER_PLANT_STARTER;
const defaults = Object.fromEntries(T.inputs.map((i) => [i.key, i.default])) as Record<string, string | number | boolean>;
const tpl = { geometry: null, inputs: T.inputs, visual: null, rates: T.rates } as never;
const pic = (over: Record<string, unknown> = {}) => pictureFor(tpl, null, { ...defaults, ...over }, []).model!;
const group = (over: Record<string, unknown>, key: string) => plantWorks({ ...defaults, ...over }, { rollWidthM: 8 }).find((g) => g.key === key)!;

describe("plant works beside the pit", () => {
  it("the stored wastewater template gets the site with every demo part", () => {
    const m = pic();
    expect(m.geometry).toBe("earthworks");
    expect(m.parts!.map((p) => p.key)).toEqual(["earthworks", "soil_replacement", "hdpe", "testing", "concrete", "waterproofing", "geotextile"]);
    const texts = m.labels!.map((l) => l.text);
    expect(texts).toContain("Soil replacement 2,500 m² × 1 m = 2,500 m³");
    expect(texts).toContain("HDPE liner 4,000 m² · 2.0 mm");
    expect(texts).toContain("8 tanks · 650 m³ test water each");
    expect(texts).toContain("hold 7 days");
    // The tip figure is the template's own rule: (exc + replaced - put back) x swell = (8000 + 2500 - 4500) x 1.25.
    expect(texts).toContain("To tip 7,500 m³ loose");
  });

  it("the excavation template has no plant works", () => {
    expect(hasPlantWorks(EXCAVATION_STARTER.inputs.map((i) => i.key))).toBe(false);
    expect(plantWorks({ exc_m3: 500, soil_type: "sand" })).toHaveLength(0);
  });

  it("the replacement layer is exactly area x depth and shows its fill", () => {
    const layer = (g: ReturnType<typeof group>) => g.pieces.find((p) => p.lines?.includes("rcp") && p.kind === "box")!;
    const a = group({}, "soil_replacement");
    const b = group({ repl_area_m2: 6000, repl_depth_m: 2, repl_fill: "crushed" }, "soil_replacement");
    expect(layer(a).dims.w * layer(a).dims.t).toBeCloseTo(2500, 3);
    expect(layer(b).dims.w * layer(b).dims.t).toBeCloseTo(6000, 3);
    expect(layer(b).dims.h).toBe(2);
    expect(layer(b).colour).not.toBe(layer(a).colour);
    expect(b.labels.map((l) => l.text)).toContain("Crushed rock base");
  });

  it("the liner is its area in roll strips with a seam between each pair", () => {
    const a = group({}, "hdpe");
    const b = group({ hdpe_area_m2: 12000, hdpe_thk: "t15" }, "hdpe");
    const spec = (g: typeof a) => g.pieces[0].spec!;
    expect(a.pieces).toHaveLength(1);
    expect(spec(b).n).toBeGreaterThan(spec(a).n);
    expect(spec(a).l * spec(a).wd).toBeCloseTo(4000, 3);
    expect(spec(b).l * spec(b).wd).toBeCloseTo(12000, 3);
    // Strips as wide as the 8 m roll (the last one narrower), so one more strip than whole rolls fit across.
    expect(spec(a).n).toBe(Math.ceil(spec(a).wd / 8));
    expect(spec(b).thin).toBe(1);
    expect(spec(a).thin).toBe(0);
    expect(linerLayout(4000, 0).strips).toBe(1);
    expect(linerLayout(1_000_000, 1).strips).toBe(80);
    expect(b.labels[0].text).toBe("HDPE liner 12,000 m² · 1.5 mm");
    expect(a.labels[1].text).toContain("seams 500 m");
  });

  it("the tanks follow the count and each holds exactly the test water", () => {
    const a = group({}, "testing");
    const b = group({ tanks_n: 20, test_m3: 1500, test_hold_days: 10 }, "testing");
    const spec = (g: typeof a) => g.pieces[0].spec!;
    expect(a.pieces).toHaveLength(1);
    expect(spec(a).n).toBe(8);
    expect(spec(b).n).toBe(20);
    const held = (g: typeof a) => Math.PI * spec(g).r ** 2 * spec(g).water_h;
    expect(held(a)).toBeCloseTo(650, 3);
    expect(held(b)).toBeCloseTo(1500, 3);
    // The wall stands above the water (a floor below it, a freeboard above), and the tanks do not touch.
    expect(a.pieces[0].dims.h).toBeGreaterThan(spec(a).water_h);
    expect(spec(a).pitch).toBeGreaterThan(2 * spec(a).r + 1);
    expect(b.labels.map((l) => l.text)).toContain("hold 10 days");
    const many = group({ tanks_n: 1000 }, "testing");
    expect(spec(many).n).toBe(40);
    expect(many.labels.map((l) => l.text).join(" ")).toContain("1,000 tanks");
    expect(many.labels.map((l) => l.text).join(" ")).toContain("40 drawn");
    expect(tankLayout(1, 0.5).r).toBeGreaterThan(0);
  });

  it("a changed input names its own part, and only that part's captions show when it is in focus", () => {
    const base = pic();
    expect(changedPart(base, pic({ repl_depth_m: 2 }))).toBe("soil_replacement");
    expect(changedPart(base, pic({ hdpe_area_m2: 9000 }))).toBe("hdpe");
    expect(changedPart(base, pic({ tanks_n: 12 }))).toBe("testing");
    expect(changedPart(base, pic({ exc_m3: 9000 }))).toBe("earthworks");
    // The whole site shows only the names of its parts; a part in focus shows its own figures and nothing else.
    expect(labelShown({ quiet: true, part: "hdpe" }, 7, null)).toBe(false);
    expect(labelShown({ quiet: false, part: "hdpe" }, 7, null)).toBe(false);
    expect(labelShown({ quiet: false, part: "hdpe", name: true }, 7, null)).toBe(true);
    expect(labelShown({ quiet: true, part: "hdpe" }, 7, "hdpe")).toBe(true);
    expect(labelShown({ quiet: false, part: "hdpe", name: true }, 7, "hdpe")).toBe(false);
    expect(labelShown({ quiet: false, part: "testing" }, 7, "hdpe")).toBe(false);
    expect(labelShown({ quiet: true, part: "earthworks" }, 1, null)).toBe(true);
    const names = base.labels!.filter((l) => l.name).map((l) => l.text);
    expect(names).toEqual(["Earthworks", "Soil replacement", "HDPE liner", "Tank testing", "Concrete structures", "Waterproofing", "Geotextile"]);
  });

  it("an estimate named after a BOQ line opens on the part the name clearly means", () => {
    const keys = pic().parts!.map((p) => p.key);
    expect(partForText("A1005 Soil replacement below structures", keys)).toBe("soil_replacement");
    expect(partForText("C1005 HDPE membrane 2.0 mm", keys)).toBe("hdpe");
    expect(partForText("Water tightness test of tanks", keys)).toBe("testing");
    expect(partForText("A1002 Excavation in any material", keys)).toBe("earthworks");
    expect(partForText("Waterproofing membrane to tank walls", keys)).toBe("waterproofing");
    expect(partForText("Excavation and soil replacement", keys)).toBeNull();
    expect(partForText("Wastewater plant civil package", keys)).toBeNull();
    expect(partForText(undefined, keys)).toBeNull();
    expect(partForText("HDPE liner", ["earthworks"])).toBeNull();
    const withHint = (hint: string) => pictureFor(tpl, null, defaults, [], hint).model!;
    expect(withHint("C1005 HDPE membrane 2.0 mm").open_part).toBe("hdpe");
    expect(withHint("Plant civil works").open_part).toBeUndefined();
  });

  it("captions never overlap and a part always fits the view", () => {
    const view = { w: 800, h: 500 };
    const a = { x: 100, y: 100, w: 200, h: 26 };
    expect(placeRects([a, { x: 250, y: 110, w: 150, h: 26 }, { x: 100, y: 140, w: 200, h: 26 }, null, { x: 700, y: 100, w: 200, h: 26 }], view)).toEqual([true, false, true, false, false]);
    for (const aspect of [0.6, 1, 1.6, 2.4]) for (const r of [10, 60, 150]) {
      const d = fitDistance(r, 38, aspect);
      const half = (38 * Math.PI) / 360;
      // The sphere of the part subtends less than the narrower half-angle of the view.
      expect(Math.asin(r / d)).toBeLessThan(Math.min(half, Math.atan(Math.tan(half) * aspect)));
    }
    const big = pic({ hdpe_area_m2: 12000, tanks_n: 20, test_m3: 1500 });
    for (const p of big.parts!) expect(partView(p, 14, 38, 1.6).dist).toBeGreaterThan(p.radius * 3);
  });

  it("zero and huge values stay sane", () => {
    expect(pic({ repl_area_m2: 0, hdpe_area_m2: 0, tanks_n: 0, concrete_m3: 0, wp_area_m2: 0, gt_area_m2: 0 }).parts).toHaveLength(1);
    const big = pic({ repl_area_m2: 1_000_000, repl_depth_m: 6, hdpe_area_m2: 1_000_000, tanks_n: 1000, test_m3: 1_000_000, exc_m3: 10_000_000 });
    expect(big.pieces.length).toBeLessThan(260);
    for (const p of big.pieces) for (const n of [...p.pos, p.dims.w, p.dims.h, p.dims.t]) expect(Number.isFinite(n)).toBe(true);
  });
});
