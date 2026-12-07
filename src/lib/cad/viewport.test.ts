import { describe, expect, it } from "vitest";
import { boxesTouch, fitView, groupTransform, lerpView, panBy, scaleRange, toScreen, toWorld, visibleBox, zoomAt } from "./viewport";

const z = { w: 800, h: 600 };
const near = (a: number, b: number, e = 1e-6) => expect(Math.abs(a - b)).toBeLessThan(e);

describe("the camera of the Drawing view", () => {
  it("screen and drawing coordinates round-trip, with y pointing up in the drawing", () => {
    const v = { cx: 100, cy: 50, s: 2 };
    expect(toScreen(v, z, 100, 50)).toEqual([400, 300]);
    expect(toScreen(v, z, 110, 60)).toEqual([420, 280]);
    const [x, y] = toWorld(v, z, 123, 456);
    const [px, py] = toScreen(v, z, x, y);
    near(px, 123); near(py, 456);
  });

  it("fits a box whole with padding, in either direction, and centres it", () => {
    const f = fitView([0, 0, 1000, 500], z, 0.06);
    near(f.cx, 500); near(f.cy, 250);
    expect(f.s).toBeCloseTo(800 / (1000 * 1.12), 6);
    const tall = fitView([0, 0, 100, 1000], z, 0);
    expect(tall.s).toBeCloseTo(0.6, 6);
    expect(fitView(null, z)).toEqual({ cx: 0, cy: 0, s: 1 });
    expect(fitView([5, 5, 5, 5], z).s).toBe(1);
    const [x0, y0, x1, y1] = visibleBox(f, z);
    expect(x0).toBeLessThan(0); expect(y0).toBeLessThan(0); expect(x1).toBeGreaterThan(1000); expect(y1).toBeGreaterThan(500);
  });

  it("zooming keeps the point under the pointer where it is, and stays inside the scale range", () => {
    const v = { cx: 0, cy: 0, s: 1 };
    const [x, y] = toWorld(v, z, 600, 100);
    const w = zoomAt(v, z, 2, 600, 100, 0.1, 100);
    expect(w.s).toBe(2);
    const [px, py] = toScreen(w, z, x, y);
    near(px, 600); near(py, 100);
    expect(zoomAt(v, z, 1000, 0, 0, 0.1, 5).s).toBe(5);
    expect(zoomAt(v, z, 0.0001, 0, 0, 0.1, 5).s).toBe(0.1);
    expect(zoomAt({ ...v, s: 5 }, z, 2, 0, 0, 0.1, 5)).toEqual({ ...v, s: 5 });
    expect(scaleRange(2)).toEqual([0.25, 8000]);
  });

  it("dragging moves the drawing with the pointer", () => {
    const v = panBy({ cx: 0, cy: 0, s: 2 }, 20, 10);
    expect(v).toEqual({ cx: -10, cy: 5, s: 2 });
    expect(toScreen(v, z, 0, 0)).toEqual([420, 310]);
  });

  it("builds the transform that flips y, and blends two views in log scale", () => {
    expect(groupTransform({ cx: 0, cy: 0, s: 2 }, z)).toBe("translate(400.000 300.000) scale(2 -2)");
    const m = lerpView({ cx: 0, cy: 0, s: 1 }, { cx: 10, cy: 10, s: 100 }, 0.5);
    expect(m).toEqual({ cx: 5, cy: 5, s: 10 });
    expect(boxesTouch([0, 0, 10, 10], [10, 10, 20, 20])).toBe(true);
    expect(boxesTouch([0, 0, 10, 10], [11, 0, 20, 5])).toBe(false);
  });
});
