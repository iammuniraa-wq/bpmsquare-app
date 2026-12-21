import { describe, expect, it } from "vitest";
import { PCBS_ELEMENT_ITEMS } from "@/extensions/pcbs/elementItems";
import { appliesTo, basisQuantity, buildItem, computeBom, computeRoute, dimsText, typeCodeOf } from "./engine";
import { cleanConfig, patternProblem, resolveConfig } from "./config";
import type { ElementItemConfig, EngineElement } from "./types";

// The first element of the client's own workbook (BCC.xlsx, sheet C20M-MO-PRECAST, row 9): the numbers on the right are the workbook's own
// cached results for that row, so a rule that drifts from the client's sheet fails here.
const IPL_1001: EngineElement = {
  element_code: "P26/29-C20M-MO-IPL-1001", element_type: null, qty: 22, volume_m3: 2.71, area_m2: 13.1592, length_m: null, weight_t: 6.775,
  attrs: {
    "HEIGHT (m)": 3.54, "WIDTH (m)": 5.48, "THICK (m)": 0.25, "VOL. (m³) GRAY": 2.71,
    "θ12.7 mm STRAND (TONS)": 0.011193, "θ6mm WIRE LOOP PEIKKO PVL 60": 16, "CORR. PIPE θ60": 0.625,
    "EXTRUDE POLYSTERENE (32-35kg/m3) 50mm": 5.26368, "EXTRUDE POLYSTERENE (32-35kg/m3) 100mm": 12.28192, "PEIKKO PDM 120 (pcs)": 5.2,
    "2.5m x 5.6m WWF x 200²mm θ6mm": 0.939943, "2.5m x 5.6m WWF x 200²mm θ10mm": 0.939943,
    "θ6 mm x 12 m (Kgs)": 11.988, "θ8 mm x 12 m (Kgs)": 9.401, "θ10 mm x 12 m (Kgs)": 53.938, "θ16 mm x 12 m (Kgs)": 110.426,
    "Tie Wire #22 (ROLL)": 0.530723, "30 CH SPACER (BLACK) (PCS)": 73, "PLASTIC CHAMFER (10mm) (PCS)": 3.04, "MAN-HOUR (MH)": 54.2,
  },
};

const cfg = PCBS_ELEMENT_ITEMS;
const qtyOf = (lines: { sku: string; qty: number }[], sku: string) => lines.find((l) => l.sku === sku)?.qty;

describe("the type of an element", () => {
  it("is found inside the element number by the workspace's pattern", () => {
    expect(typeCodeOf({ element_code: "P26/29-C20M-MO-IPL-1001", element_type: null }, cfg)).toBe("IPL");
    expect(typeCodeOf({ element_code: "P26/29-C20M-MO-STF-3004", element_type: null }, cfg)).toBe("STF");
    expect(typeCodeOf({ element_code: "P26/29-V1A-SC-3001", element_type: null }, cfg)).toBe("SC");
    // Hollow core carries its thickness in the code; it is still HC, so the Hole form route takes it and PC Form leaves it out.
    expect(typeCodeOf({ element_code: "P26/29-C20M-HC20-2001", element_type: "HC20" }, cfg)).toBe("HC");
    const hc = { element_code: "P26/29-C20M-HC20-2001", element_type: null, qty: 1, volume_m3: 1.2, area_m2: 8.1, length_m: 6.75, weight_t: 2.9 };
    expect(computeRoute(hc, cfg).map((o) => [o.name, o.hours])).toEqual([["Hole form", 1.77]]);
    expect(computeRoute({ ...hc, element_code: "P26/29-C20M-MO-IPL-1001" }, cfg).map((o) => [o.name, o.hours])).toEqual([["PC Form", 24]]);
  });
  it("prefers a type the schedule states when the workspace names that code", () => {
    expect(typeCodeOf({ element_code: "X-IPL-1", element_type: "spl" }, cfg)).toBe("SPL");
  });
  it("is null when nothing says", () => {
    expect(typeCodeOf({ element_code: "WALL1", element_type: null }, cfg)).toBeNull();
  });
  it("matches rules by type, with * for all", () => {
    expect(appliesTo(["*"], null)).toBe(true);
    expect(appliesTo(["IPL", "SPL"], "SPL")).toBe(true);
    expect(appliesTo(["IPL"], "PP")).toBe(false);
    expect(appliesTo(["IPL"], null)).toBe(false);
    expect(appliesTo(["*", "!HC"], "HC")).toBe(false);
    expect(appliesTo(["*", "!HC"], "IPL")).toBe(true);
    expect(appliesTo(["*", "!HC"], null)).toBe(true);
  });
});

describe("the bill of materials of one piece (BCC.xlsx row 9, IPL-1001)", () => {
  const { lines, left_out } = computeBom(IPL_1001, cfg);

  it("gives the concrete mix at the workbook's rates per m3", () => {
    expect(qtyOf(lines, "0101020001")).toBeCloseTo(1.8889, 4);   // sand 2.71 x 0.697
    expect(qtyOf(lines, "0101010003")).toBeCloseTo(1.2466, 4);   // 3/8" Summan x 0.46
    expect(qtyOf(lines, "0101010002")).toBeCloseTo(1.8699, 4);   // 3/4" Summan x 0.69
    expect(qtyOf(lines, "0101030003")).toBeCloseTo(1.0705, 4);   // grey cement x 0.395 (1.07045)
    expect(qtyOf(lines, "0101040017")).toBeCloseTo(0.0678, 4);   // micro silica 25 kg/m3, in tons (0.06775)
    expect(qtyOf(lines, "0101040021")).toBe(13.55);              // Hyper Plast 5 l/m3
    expect(qtyOf(lines, "0101040022")).toBe(10.84);              // Flocrete 4 l/m3
  });

  it("reads rebar kg from the schedule and gives tons", () => {
    expect(qtyOf(lines, "0104000030")).toBeCloseTo(0.012, 4);    // 6 mm: 11.988 kg
    expect(qtyOf(lines, "0104000004")).toBeCloseTo(0.0539, 4);   // 10 mm: 53.938 kg
    expect(qtyOf(lines, "0104000006")).toBeCloseTo(0.1104, 4);   // 16 mm: 110.426 kg
    expect(qtyOf(lines, "0104000005")).toBeUndefined();          // 12 mm: the element has none
  });

  it("takes embeds and accessories from the schedule columns the element carries", () => {
    expect(qtyOf(lines, "0105000024")).toBe(16);                 // connecting loop PVL 60
    expect(qtyOf(lines, "0102000008")).toBeCloseTo(12.2819, 4);  // polystyrene 100 mm sheets
    expect(qtyOf(lines, "0102000006")).toBeCloseTo(5.2637, 4);   // polystyrene 50 mm sheets
    expect(qtyOf(lines, "0104000016")).toBeCloseTo(0.9399, 4);   // mesh 6 mm
    expect(qtyOf(lines, "0104000046")).toBe(5.2);                // diagonal tie
    expect(qtyOf(lines, "0204000004")).toBe(3.04);               // chamfer
    expect(qtyOf(lines, "0104000022")).toBeCloseTo(0.5307, 4);   // tie wire rolls
    expect(qtyOf(lines, "0105000026")).toBeUndefined();          // no anchor on this element
  });

  it("does not add white cement for an element with no white concrete", () => {
    expect(qtyOf(lines, "0101030002")).toBeUndefined();
  });

  it("reports the black spacer as needing an item code, with the quantity the workbook gives, and does not write it", () => {
    const black = left_out.find((l) => l.label.includes("black"));
    expect(black).toMatchObject({ kind: "needs_code", sku: "", qty: 73, uom: "Pcs" });
    expect(lines.some((l) => l.label.includes("(black)") && l.label.includes("Chair"))).toBe(false);
  });

  it("flags the medium-confidence items so a person confirms them", () => {
    expect(lines.find((l) => l.sku === "0101020001")?.confidence).toBe("medium");
    expect(lines.find((l) => l.sku === "0101040021")?.confidence).toBe("high");
  });
});

describe("the item and its route", () => {
  const item = buildItem(IPL_1001, cfg)!;
  it("is numbered by the element number, in the configured group and unit, with the size in its name", () => {
    expect(item).toMatchObject({ sku: "P26/29-C20M-MO-IPL-1001", category: "Precast", uom: "Pcs", type_code: "IPL", pieces: 22 });
    expect(item.name).toBe("P26/29-C20M-MO-IPL-1001 (3540 x 5480 x 250 mm)");
  });
  it("proposes PC Form at 20 hours per m3 (the workbook's MAN-HOUR 54.2)", () => {
    expect(item.route).toEqual([{ name: "PC Form", hours: 54.2, route_group: "RT", resource_group: null }]);
  });
  it("has no size in its name when the schedule gave none", () => {
    expect(dimsText({ ...IPL_1001, attrs: {} }, cfg)).toBeNull();
    expect(buildItem({ ...IPL_1001, attrs: {} }, cfg)!.name).toBe("P26/29-C20M-MO-IPL-1001");
  });
  it("is null for an element with no number", () => {
    expect(buildItem({ ...IPL_1001, element_code: null }, cfg)).toBeNull();
    expect(buildItem({ ...IPL_1001, element_code: "  " }, cfg)).toBeNull();
  });
});

describe("elements the rules cannot fully work out", () => {
  it("an element with no volume gets no rate lines, says why, and still gets its schedule columns", () => {
    const e: EngineElement = { ...IPL_1001, volume_m3: null };
    const { lines, left_out } = computeBom(e, cfg);
    expect(qtyOf(lines, "0101020001")).toBeUndefined();
    expect(left_out.filter((l) => l.kind === "no_basis").length).toBeGreaterThanOrEqual(7);
    expect(qtyOf(lines, "0104000004")).toBeCloseTo(0.0539, 4);
    expect(computeRoute(e, cfg)).toEqual([]);
  });
  it("an element with no attrs at all still gets the concrete mix", () => {
    const { lines } = computeBom({ ...IPL_1001, attrs: {} }, cfg);
    expect(lines).toHaveLength(7);
  });
  it("a zero or text value in a schedule column means the element does not use that component", () => {
    const { lines } = computeBom({ ...IPL_1001, attrs: { "θ10 mm x 12 m (Kgs)": 0, "θ8 mm x 12 m (Kgs)": "n/a" } }, cfg);
    expect(qtyOf(lines, "0104000004")).toBeUndefined();
    expect(qtyOf(lines, "0104000003")).toBeUndefined();
  });
  it("matches schedule columns without case or repeated spaces", () => {
    const { lines } = computeBom({ ...IPL_1001, attrs: { "  tie  wire #22 (roll) ": 2 } }, cfg);
    expect(qtyOf(lines, "0104000022")).toBe(2);
  });
});

describe("a rule set is data", () => {
  const small: ElementItemConfig = {
    item_group: "Grp", uom: "Pcs", type_code_pattern: "", types: {},
    sets: [
      { id: "a", label: "All", types: ["*"], lines: [{ id: "x", label: "Cement", sku: "C1", basis: "per_m3", qty: 0.4, uom: "t", scrap_pct: 5 }] },
      { id: "b", label: "Walls only", types: ["WP"], lines: [{ id: "y", label: "Cement again", sku: "C1", basis: "per_m3", qty: 0.1, uom: "t" }, { id: "z", label: "Spacers", sku: "S1", basis: "per_m2", qty: 5.5125, uom: "Pcs", round_up: true }] },
    ],
    operations: [{ id: "o", name: "Cast", types: ["WP"], basis: "per_piece", hours: 3 }],
  };
  const wall: EngineElement = { element_code: "W-1", element_type: "wp", qty: 4, volume_m3: 2, area_m2: 4, length_m: null, weight_t: null };

  it("sums a component that two rule groups both name into one line", () => {
    const { lines } = computeBom(wall, small);
    expect(lines.find((l) => l.sku === "C1")).toMatchObject({ qty: 1, scrap_pct: 5 });
  });
  it("rounds whole pieces up", () => {
    expect(qtyOf(computeBom(wall, small).lines, "S1")).toBe(23); // 4 x 5.5125 = 22.05
  });
  it("applies a rule group only to the types it names", () => {
    expect(computeBom({ ...wall, element_type: "x" }, small).lines.map((l) => l.sku)).toEqual(["C1"]);
  });
  it("proposes a per-piece operation", () => {
    expect(computeRoute(wall, small)).toEqual([{ name: "Cast", hours: 3, route_group: null, resource_group: null }]);
  });
  it("basis quantities", () => {
    expect(basisQuantity(wall, "per_piece")).toBe(1);
    expect(basisQuantity(wall, "per_m")).toBeNull();
    expect(basisQuantity({ ...wall, attrs: { N: "1,200" } }, "attr", "n")).toBe(1200);
  });
});

describe("checking a rule set", () => {
  it("the PCBS starting set is valid as it stands", () => {
    const c = cleanConfig(PCBS_ELEMENT_ITEMS);
    expect(c.ok).toBe(true);
    if (c.ok) {
      expect(c.config.sets[0].lines).toHaveLength(8);
      expect(c.config.sets.flatMap((s) => s.lines).filter((l) => !l.sku)).toHaveLength(1);
    }
  });
  it("uses the workspace's saved copy before the extension's default, and nothing without either", () => {
    expect(resolveConfig(undefined, PCBS_ELEMENT_ITEMS).source).toBe("default");
    expect(resolveConfig({ ...PCBS_ELEMENT_ITEMS, item_group: "Mine" }, PCBS_ELEMENT_ITEMS)).toMatchObject({ source: "workspace", config: { item_group: "Mine" } });
    expect(resolveConfig(undefined, null)).toEqual({ config: null, source: "none" });
    // a saved copy that no longer validates falls back to the default instead of hiding the tab
    expect(resolveConfig({ item_group: "" }, PCBS_ELEMENT_ITEMS).source).toBe("default");
  });
  it("refuses what cannot be understood, with a sentence", () => {
    const bad = (patch: Record<string, unknown>) => cleanConfig({ ...PCBS_ELEMENT_ITEMS, ...patch });
    expect(bad({ item_group: " " })).toMatchObject({ ok: false });
    expect(bad({ sets: [{ id: "s", label: "S", types: ["*"], lines: [{ label: "A", sku: "x y;DROP", basis: "per_m3", qty: 1, uom: "t" }] }] })).toMatchObject({ ok: false, error: expect.stringContaining("item number") });
    expect(bad({ sets: [{ id: "s", label: "S", types: ["*"], lines: [{ label: "A", sku: "A1", basis: "per_m3", qty: -1, uom: "t" }] }] })).toMatchObject({ ok: false });
    expect(bad({ sets: [{ id: "s", label: "S", types: ["*"], lines: [{ label: "A", sku: "A1", basis: "attr", qty: 1, uom: "t" }] }] })).toMatchObject({ ok: false, error: expect.stringContaining("schedule column") });
    expect(bad({ sets: [{ id: "s", label: "S", types: ["*"], lines: [{ label: "A", sku: "A1", basis: "nonsense", qty: 1, uom: "t" }] }] })).toMatchObject({ ok: false });
  });
  it("only accepts a short type pattern with one group and no repeat inside a repeat", () => {
    expect(patternProblem("-([A-Z]+)-\\d+$")).toBeNull();
    expect(patternProblem("(a+)+$")).toMatch(/repeat/);
    expect(patternProblem("[A-")).toMatch(/not a valid/);
    expect(patternProblem("-[A-Z]+-")).toMatch(/one group/);
    expect(patternProblem("(a)(b)")).toMatch(/one group/);
    expect(patternProblem("x".repeat(101))).toMatch(/longer/);
  });
  it("keeps an unnamed type list and makes empty types mean every type", () => {
    const c = cleanConfig({ ...PCBS_ELEMENT_ITEMS, sets: [{ id: "s", label: "S", types: [], lines: [] }] });
    expect(c.ok && c.config.sets[0].types).toEqual(["*"]);
  });
});
