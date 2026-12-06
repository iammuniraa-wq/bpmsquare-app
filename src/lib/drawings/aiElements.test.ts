import { describe, expect, it } from "vitest";
import { AI_LIMITS, cleanLoadedElements, parseAiElements } from "./aiElements";

const row = (over: Record<string, unknown> = {}) => ({
  element_code: "P26/29-C20M-MO-IPL-1001", element_type: "IPL", building: null, level: null, qty: 22, volume_m3: 2.71, area_m2: 13.1592, length_m: null, weight_t: 6.775,
  height_m: 3.54, width_m: 5.48, thickness_m: 0.25, evidence: "table 2, row 1", confidence: "high", ...over,
});

describe("reading the model's answer", () => {
  it("keeps a printed row as it is and carries the dimensions as the columns a workspace's rules read", () => {
    const r = parseAiElements({ elements: [row()], notes: "" });
    expect(r.elements).toHaveLength(1);
    expect(r.elements[0]).toMatchObject({ element_code: "P26/29-C20M-MO-IPL-1001", qty: 22, volume_m3: 2.71, weight_t: 6.775, weight_calculated: false });
    expect(r.elements[0].attrs).toMatchObject({ "HEIGHT (m)": 3.54, "WIDTH (m)": 5.48, "THICK (m)": 0.25 });
    expect(r.warnings).toEqual([]);
  });

  it("works volume, area and weight out from the dimensions only when the file does not print them, and says so", () => {
    const r = parseAiElements({ elements: [row({ volume_m3: null, area_m2: null, weight_t: null })] });
    expect(r.elements[0].volume_m3).toBeCloseTo(4.8498, 3);   // 3.54 x 5.48 x 0.25 = 4.8498
    expect(r.elements[0].area_m2).toBeCloseTo(19.3992, 4);
    expect(r.elements[0]).toMatchObject({ weight_calculated: true });
    expect(r.elements[0].weight_t).toBeCloseTo(12.1245, 3);   // volume x 2.5
    expect(r.warnings.map((w) => w.message).join(" ")).toMatch(/volume worked out/);
  });

  it("drops a value that is out of range instead of clamping it to something believable", () => {
    const r = parseAiElements({ elements: [row({ volume_m3: 99999, weight_t: -4, qty: 1e9 })] });
    expect(r.elements[0].volume_m3).toBeCloseTo(4.8498, 3);   // fell back to the dimensions
    expect(r.elements[0].qty).toBe(1);
    expect(r.warnings.some((w) => /not stated, 1 assumed/.test(w.message))).toBe(true);
  });

  it("leaves out a row with no mark and a repeated mark, and counts them", () => {
    const r = parseAiElements({ elements: [row(), row(), row({ element_code: "  " }), row({ element_code: "B-2" })] });
    expect(r.elements.map((e) => e.element_code)).toEqual(["P26/29-C20M-MO-IPL-1001", "B-2"]);
    expect(r.dropped).toBe(2);
  });

  it("flags low confidence so a person checks the row", () => {
    const r = parseAiElements({ elements: [row({ confidence: "low", evidence: "scaled from the picture" })] });
    expect(r.low_confidence).toBe(1);
    expect(r.warnings[0].message).toMatch(/low confidence/);
  });

  it("treats a wrong shape as an empty reading, never a crash", () => {
    expect(parseAiElements(null).elements).toEqual([]);
    expect(parseAiElements({ elements: "x" }).elements).toEqual([]);
    expect(parseAiElements({ elements: [null, 4, "a"] }).elements).toEqual([]);
  });

  it("stops at the limit", () => {
    const many = Array.from({ length: AI_LIMITS.maxElements + 5 }, (_, i) => row({ element_code: `E-${i}` }));
    const r = parseAiElements({ elements: many });
    expect(r.elements).toHaveLength(AI_LIMITS.maxElements);
    expect(r.dropped).toBe(5);
  });
});

describe("the rows a person confirms are checked again before they are stored", () => {
  it("accepts rows the reader produced", () => {
    const read = parseAiElements({ elements: [row()] });
    const c = cleanLoadedElements(JSON.parse(JSON.stringify(read.elements)));
    expect(c.error).toBeUndefined();
    expect(c.elements[0]).toMatchObject({ element_code: "P26/29-C20M-MO-IPL-1001", qty: 22, volume_m3: 2.71 });
  });
  it("refuses an empty list, a missing mark and a repeated mark", () => {
    expect(cleanLoadedElements([]).error).toBeTruthy();
    expect(cleanLoadedElements([{ qty: 1 }]).error).toMatch(/mark/);
    expect(cleanLoadedElements([{ element_code: "A" }, { element_code: "A" }]).error).toMatch(/twice/);
  });
  it("drops an absurd number and an attribute that is not a number or text", () => {
    const c = cleanLoadedElements([{ element_code: "A", qty: 2, volume_m3: 1e12, attrs: { ok: 1, bad: { x: 1 }, text: "a" } }]);
    expect(c.elements[0].volume_m3).toBeNull();
    expect(c.elements[0].attrs).toEqual({ ok: 1, text: "a" });
  });
});
