import { describe, expect, it, vi } from "vitest";
import { boxExtent, coreCount, coreGeometry, knownShape, LruCache, panelCuts, shapeKey, strandXs, thumbSize, slabDrawLength } from "./shapes";

describe("panelCuts", () => {
  it("treats y = 0 as a door and anything above as a window", () => {
    const c = panelCuts(5000, 3400, [{ x: 500, y: 0, w: 1000, h: 2100 }, { x: 2500, y: 900, w: 1200, h: 1200 }]);
    expect(c.doors).toEqual([{ x: 500, y: 0, w: 1000, h: 2100 }]);
    expect(c.windows).toEqual([{ x: 2500, y: 900, w: 1200, h: 1200 }]);
  });
  it("clips what leaves the panel and drops what is nothing", () => {
    const c = panelCuts(2000, 3000, [{ x: 1500, y: 0, w: 1000, h: 5000 }, { x: -50, y: 800, w: 1400, h: 100 }, { x: 100, y: 100, w: 0, h: 50 }, { x: 4000, y: 0, w: 500, h: 500 }]);
    expect(c.doors).toEqual([{ x: 1500, y: 0, w: 500, h: 2990 }]);
    expect(c.windows).toEqual([{ x: 10, y: 800, w: 1340, h: 100 }]);
  });
  it("never lets a window touch the edge", () => {
    const [w] = panelCuts(2000, 3000, [{ x: 0, y: 2900, w: 2000, h: 400 }]).windows;
    expect(w.x).toBe(10); expect(w.x + w.w).toBe(1990); expect(w.y + w.h).toBe(2990);
  });
  it("drops overlapping openings so the outline stays valid", () => {
    const c = panelCuts(6000, 3400, [
      { x: 1000, y: 0, w: 1000, h: 2100 }, { x: 1500, y: 0, w: 1000, h: 2100 },
      { x: 1200, y: 900, w: 500, h: 500 },
      { x: 4000, y: 900, w: 800, h: 800 }, { x: 4300, y: 1000, w: 800, h: 800 },
    ]);
    expect(c.doors).toEqual([{ x: 1000, y: 0, w: 1000, h: 2100 }, { x: 2000, y: 0, w: 500, h: 2100 }]);
    expect(c.windows).toEqual([{ x: 4000, y: 900, w: 800, h: 800 }]);
  });
  it("is empty for no openings or no size", () => {
    expect(panelCuts(5000, 3000, null)).toEqual({ doors: [], windows: [] });
    expect(panelCuts(0, 3000, [{ x: 0, y: 0, w: 10, h: 10 }])).toEqual({ doors: [], windows: [] });
  });
});

describe("hollow core", () => {
  it("counts the cores by thickness", () => {
    expect([150, 200, 265, 320, 400, 500].map(coreCount)).toEqual([7, 6, 5, 5, 4, 3]);
    expect(coreCount(0)).toBe(0);
  });
  it("keeps every core inside the slab and apart from its neighbour", () => {
    for (const t of [150, 200, 265, 320, 400]) {
      const g = coreGeometry(t);
      expect(g.rx * 2).toBeLessThan(g.pitch);
      expect(g.cy + g.ry).toBeLessThan(t / 1000);
      expect(g.cy - g.ry).toBeGreaterThan(0);
    }
  });
  it("draws strands only when the count is known", () => {
    expect(strandXs(null)).toEqual([]);
    expect(strandXs(0)).toEqual([]);
    expect(strandXs(6)).toHaveLength(6);
    expect(strandXs(99)).toHaveLength(24);
    const xs = strandXs(4);
    expect(xs[0]).toBeGreaterThan(-0.6); expect(xs[3]).toBeLessThan(0.6);
  });
});

describe("knownShape", () => {
  const base = { board: "precast" as const, width_mm: 5000, height_mm: 3400, thickness_mm: 250, openings: null, strands: null };
  it("is null when the size is not known", () => {
    expect(knownShape({ ...base, width_mm: null })).toBeNull();
    expect(knownShape({ ...base, height_mm: null })).toBeNull();
    expect(knownShape({ ...base, board: "hollow_core", thickness_mm: null })).toBeNull();
  });
  it("reads a panel and a slab in metres", () => {
    expect(knownShape(base)).toEqual({ kind: "panel", w: 5, h: 3.4, t: 0.25 });
    expect(knownShape({ ...base, board: "hollow_core", width_mm: 9000, height_mm: null, thickness_mm: 200 })).toEqual({ kind: "slab", length: 9, width: 1.2, t: 0.2 });
  });
  it("keeps the shape key apart for different openings", () => {
    expect(shapeKey(base)).not.toBe(shapeKey({ ...base, openings: [{ x: 1, y: 0, w: 2, h: 3 }] }));
  });
});

describe("pictures to scale", () => {
  it("scales a panel by pixels per metre, a longer panel being wider", () => {
    const a = thumbSize({ kind: "panel", w: 3, h: 3, t: 0.2 }, { pxPerM: 13 }), b = thumbSize({ kind: "panel", w: 6, h: 3, t: 0.2 }, { pxPerM: 13 });
    expect(b.w).toBeGreaterThan(a.w);
    expect(a.ppm).toBe(13);
  });
  it("fits a fixed width", () => {
    const t = thumbSize({ kind: "panel", w: 5, h: 3.4, t: 0.25 }, { width: 72 });
    expect(Math.abs(t.w - 72)).toBeLessThanOrEqual(1);
  });
  it("measures a turned box", () => {
    expect(boxExtent(2, 1, 1, 0, 0)).toEqual({ w: 2, h: 1 });
    expect(boxExtent(2, 1, 1, Math.PI / 2, 0).w).toBeCloseTo(1);
  });
  it("draws a long slab no longer than the cap", () => {
    expect(slabDrawLength(12)).toBe(6);
    expect(slabDrawLength(0.1)).toBe(0.6);
  });
});

describe("LruCache", () => {
  it("throws the least recently used away and says so", () => {
    const gone = vi.fn();
    const c = new LruCache<number>(2, gone);
    c.set("a", 1); c.set("b", 2);
    c.get("a");
    c.set("c", 3);
    expect(gone).toHaveBeenCalledWith(2, "b");
    expect(c.has("a")).toBe(true); expect(c.has("b")).toBe(false); expect(c.size).toBe(2);
  });
  it("replaces a key without evicting", () => {
    const gone = vi.fn();
    const c = new LruCache<number>(2, gone);
    c.set("a", 1); c.set("a", 2); c.set("b", 3);
    expect(gone).not.toHaveBeenCalled();
    expect(c.get("a")).toBe(2);
  });
  it("clear disposes everything", () => {
    const gone = vi.fn();
    const c = new LruCache<number>(5, gone);
    c.set("a", 1); c.set("b", 2); c.clear();
    expect(gone).toHaveBeenCalledTimes(2); expect(c.size).toBe(0);
  });
});
