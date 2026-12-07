import { describe, expect, it } from "vitest";
import { ARC, CIRCLE, LINE, POLY, emptyBox, geoDistance, geoPath, growGeo, handleBoxes, handleShapes, layerPaths, pickAt, textCorners, textDistance, textMetrics, type DrawingLayout, type TextPrim } from "./drawingModel";

const layout = (geo: number[][], text: TextPrim[] = []): DrawingLayout => ({ name: "Model", kind: "model", extents: null, paper: null, geo, text, dropped: 0 });
const near = (a: number, b: number, e = 0.05) => expect(Math.abs(a - b)).toBeLessThan(e);

describe("SVG path data of a primitive", () => {
  it("a line, a circle (two arcs), an arc and a polyline with and without a bulge", () => {
    expect(geoPath([LINE, 0, 0, 1, 2, 3, 4])).toBe("M1 2L3 4");
    expect(geoPath([CIRCLE, 0, 0, 10, 10, 5])).toBe("M15 10A5 5 0 1 0 5 10A5 5 0 1 0 15 10");
    expect(geoPath([ARC, 0, 0, 0, 0, 10, 0, 90])).toBe("M10 0A10 10 0 0 1 0 10");
    expect(geoPath([ARC, 0, 0, 0, 0, 10, 0, 270])).toMatch(/A10 10 0 1 1/);
    expect(geoPath([ARC, 0, 0, 0, 0, 10, 0, 360])).toBe(geoPath([CIRCLE, 0, 0, 0, 0, 10]));
    expect(geoPath([POLY, 0, 0, 1, 0, 0, 0, 10, 0, 0, 10, 10, 0])).toBe("M0 0L10 0L10 10Z");
    expect(geoPath([POLY, 0, 0, 0, 0, 0, 1, 100, 0, 0])).toBe("M0 0A50 50 0 0 1 100 0");
    expect(geoPath([POLY, 0, 0, 0, 0, 0, -1, 100, 0, 0])).toBe("M0 0A50 50 0 0 0 100 0");
    expect(geoPath([POLY, 0, 0, 0])).toBe("");
  });

  it("makes one path per layer", () => {
    const paths = layerPaths(layout([[LINE, 0, 1, 0, 0, 1, 1], [LINE, 1, 2, 5, 5, 6, 6], [LINE, 0, 3, 2, 2, 3, 3]]));
    expect([...paths.keys()].sort()).toEqual([0, 1]);
    expect(paths.get(0)).toBe("M0 0L1 1M2 2L3 3");
  });

  it("collects what belongs to a handle for the highlight", () => {
    const l = layout([[LINE, 0, 1, 0, 0, 1, 1], [LINE, 0, 2, 5, 5, 6, 6]], [[0, 1, 0, 0, 5, 0, "A", 0], [0, 2, 9, 9, 5, 0, "B", 0]]);
    const s = handleShapes(l, 1);
    expect(s.path).toBe("M0 0L1 1");
    expect(s.texts.map((t) => t[6])).toEqual(["A"]);
  });
});

describe("boxes", () => {
  it("a polyline's box includes the bulge of its arcs", () => {
    const b = emptyBox();
    growGeo(b, [POLY, 0, 0, 0, 0, 0, 1, 100, 0, 0]);
    expect(b[1]).toBeCloseTo(-50, 6);
    const c = emptyBox();
    growGeo(c, [POLY, 0, 0, 1, 0, 0, 3, 100, 0, 0]);
    expect(c[3] - c[1]).toBeGreaterThan(100);
  });

  it("a text's box follows its rotation, anchor and number of lines, with a fallback height when the file states none", () => {
    const t: TextPrim = [0, 1, 100, 100, 10, 0, "ABCD\nEF", 1];
    expect(textMetrics(t, 3)).toEqual({ h: 10, w: 24, lines: 2 });
    expect(textMetrics([0, 1, 0, 0, 0, 0, "X", 0], 3).h).toBe(3);
    const c = textCorners(t, 3);
    near(Math.min(...c.map((p) => p[0])), 88); near(Math.max(...c.map((p) => p[0])), 112);
    near(Math.max(...c.map((p) => p[1])), 110); near(Math.min(...c.map((p) => p[1])), 100 - 14 - 2.5);
    const r = textCorners([0, 1, 0, 0, 10, 90, "AB", 0], 3);
    near(Math.min(...r.map((p) => p[0])), -10);
  });

  it("gives every handle one box over its shapes and texts", () => {
    const l = layout([[LINE, 0, 1, 0, 0, 10, 0], [LINE, 0, 1, 0, 0, 0, 20], [LINE, 0, -1, 99, 99, 100, 100]], [[0, 1, 5, 5, 4, 0, "AB", 0]]);
    const b = handleBoxes(l, 1);
    expect([...b.keys()]).toEqual([1]);
    expect(b.get(1)).toEqual([0, 0, 10, 20]);
  });
});

describe("picking", () => {
  it("measures the distance to each kind of primitive", () => {
    near(geoDistance([LINE, 0, 0, 0, 0, 10, 0], 5, 3), 3);
    near(geoDistance([LINE, 0, 0, 0, 0, 10, 0], 14, 3), 5);
    near(geoDistance([CIRCLE, 0, 0, 0, 0, 10], 13, 0), 3);
    near(geoDistance([ARC, 0, 0, 0, 0, 10, 0, 90], 5, 5), Math.abs(Math.hypot(5, 5) - 10));
    near(geoDistance([ARC, 0, 0, 0, 0, 10, 0, 90], -10, 0), Math.hypot(10, 10));
    near(geoDistance([POLY, 0, 0, 1, 0, 0, 0, 10, 0, 0, 10, 10, 0], 5, -2), 2);
    near(geoDistance([POLY, 0, 0, 1, 0, 0, 0, 10, 0, 0, 10, 10, 0], 7, 6), 1 / Math.SQRT2, 0.001);
  });

  it("follows a bulge: the apex of a semicircle below the chord is on it, and the same arc with a negative bulge is above", () => {
    near(geoDistance([POLY, 0, 0, 0, 0, 0, 1, 100, 0, 0], 50, -50), 0, 0.01);
    near(geoDistance([POLY, 0, 0, 0, 0, 0, 1, 100, 0, 0], 50, -40), 10, 0.01);
    near(geoDistance([POLY, 0, 0, 0, 0, 0, -1, 100, 0, 0], 50, 50), 0, 0.01);
    near(geoDistance([POLY, 0, 0, 0, 0, 0, 0.5, 100, 0, 0], 50, -25), 0, 0.01);
    const big = [POLY, 0, 0, 0, 0, 0, 2, 100, 0, 0];
    expect(geoDistance(big, 50, -75)).toBeGreaterThanOrEqual(0);
  });

  it("picks the nearest shape within the tolerance, skips hidden layers, and returns nothing when nothing is near", () => {
    const l = layout([[LINE, 0, 1, 0, 0, 100, 0], [LINE, 1, 2, 0, 4, 100, 4], [LINE, 0, -1, 0, 1, 100, 1]]);
    expect(pickAt(l, 50, 2, 3, () => true, 1)).toEqual({ handle: 1, distance: 2 });
    expect(pickAt(l, 50, 3, 3, () => true, 1)).toEqual({ handle: 2, distance: 1 });
    expect(pickAt(l, 50, 3, 3, (layer) => layer !== 1, 1)).toEqual({ handle: 1, distance: 3 });
    expect(pickAt(l, 50, 50, 3, () => true, 1)).toBeNull();
  });

  it("picks a text by its box, rotated or not", () => {
    const t: TextPrim = [0, 7, 100, 100, 10, 0, "HELLO", 0];
    const l = layout([], [t]);
    expect(pickAt(l, 110, 105, 1, () => true, 1)?.handle).toBe(7);
    expect(pickAt(l, 110, 130, 1, () => true, 1)).toBeNull();
    near(textDistance(t, 100, 100, 1), 0, 1e-9);
    const up: TextPrim = [0, 7, 0, 0, 10, 90, "HELLO", 0];
    near(textDistance(up, -5, 20, 1), 0, 1e-9);
  });
});
