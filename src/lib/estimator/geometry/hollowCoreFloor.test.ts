import { describe, expect, it } from "vitest";
import {
  BEAM_DEPTH_M, COLUMN_HEIGHT_M, HC_JOINT_M, MAX_HC_SLABS, hollowCoreProfile, layoutHollowCoreFloor, slabCount, voidRatio,
} from "./hollowCoreFloor";
import { layoutGeneric } from "./generic";

describe("the cores of a hollow-core slab", () => {
  it("fits fewer, taller cores as the slab gets deeper, and about half as many in a 0.6 m slab", () => {
    const n = (w: number, mm: number) => hollowCoreProfile(w, mm / 1000).n;
    expect(n(1.2, 150)).toBe(9);
    expect(n(1.2, 200)).toBe(6);
    expect(n(1.2, 265)).toBe(6);
    expect(n(1.2, 320)).toBe(5);
    expect(n(1.2, 400)).toBe(5);
    expect(n(0.6, 200)).toBe(3);
    expect(n(0.6, 265)).toBe(3);
  });

  it("always leaves solid flanges, webs and edges, and the cores fit inside the slab", () => {
    for (const w of [0.6, 1.2, 2.4]) {
      for (const mm of [100, 150, 200, 265, 320, 400, 500]) {
        const t = mm / 1000;
        const c = hollowCoreProfile(w, t);
        expect(c.n, `${w} ${mm}`).toBeGreaterThanOrEqual(1);
        expect(c.h, `${w} ${mm}`).toBeLessThanOrEqual(t - 2 * 0.025 + 1e-9);
        expect(c.w, `${w} ${mm}`).toBeLessThanOrEqual(c.h + 1e-9);
        expect(c.pitch - c.w, `${w} ${mm} web`).toBeGreaterThanOrEqual(0.025 - 1e-4);
        // The outermost core stays inside the slab with its edge web.
        expect(((c.n - 1) / 2) * c.pitch + c.w / 2, `${w} ${mm} edge`).toBeLessThanOrEqual(w / 2 - 0.04 + 1e-3);
        const v = voidRatio(w, t, c);
        expect(v).toBeGreaterThan(0.2);
        expect(v).toBeLessThan(0.65);
      }
    }
  });
});

describe("the hollow-core floor", () => {
  it("counts the slabs the way the template does: the count when given, else the area over one slab rounded up", () => {
    expect(slabCount(7.2, 1.2, undefined, 1200)).toBe(139);
    expect(slabCount(7.2, 1.2, 10, 1200)).toBe(10);
    expect(slabCount(6, 1.2, undefined, 7.2)).toBe(1);
  });

  it("lays the slabs side by side on two beams standing on columns, with the topping on top", () => {
    const f = layoutHollowCoreFloor({ span: 7.2, width: 1.2, thickness: 0.265, count: 8, topping: 0.05 })!;
    const of = (code: string) => f.pieces.filter((p) => p.code === code);
    const slabs = of("HC");
    expect(slabs).toHaveLength(8);
    expect(of("BM")).toHaveLength(2);
    expect(of("CL").length).toBeGreaterThanOrEqual(4);
    expect(of("TP")).toHaveLength(1);
    expect(slabs[0].kind).toBe("hollow_core");
    expect(slabs[0].dims).toEqual({ w: 7.2, h: 0.265, t: 1.2 - HC_JOINT_M });
    expect(slabs[0].cores).toEqual(hollowCoreProfile(1.2, 0.265));
    expect(slabs[0].pos[2] - slabs[1].pos[2]).toBeCloseTo(1.2, 6);
    // Slabs sit on the beams, the beams on the columns, the topping on the slabs.
    const beamTop = COLUMN_HEIGHT_M + BEAM_DEPTH_M;
    expect(slabs[0].pos[1] - 0.265 / 2).toBeCloseTo(beamTop, 6);
    expect(of("TP")[0].pos[1]).toBeCloseTo(beamTop + 0.265 + 0.025, 6);
    // Each slab end bears on a beam.
    const beamX = Math.abs(of("BM")[0].pos[0]);
    expect(7.2 / 2).toBeGreaterThan(beamX - 0.2);
    expect(7.2 / 2).toBeLessThan(beamX + 0.2);
    expect(f.step_names).toEqual(["Site", "Columns", "Bearing beams", "Hollow-core slabs", "Topping"]);
    expect(slabs[0].vol).toBeLessThan(7.2 * 1.2 * 0.265);
  });

  it("draws at most the cap and says how many there are; no topping when there is none", () => {
    const f = layoutHollowCoreFloor({ span: 7.2, width: 1.2, thickness: 0.2, area: 1200 })!;
    expect(f.pieces.filter((p) => p.code === "HC")).toHaveLength(MAX_HC_SLABS);
    expect(f.slabs).toBe(139);
    expect(f.warnings.join(" ")).toContain(`Only ${MAX_HC_SLABS} of the 139 slabs`);
    expect(f.pieces.some((p) => p.code === "TP")).toBe(false);
    expect(f.step_names).not.toContain("Topping");
  });

  it("opens on the lit slab ends, close enough to see the cores", () => {
    const f = layoutHollowCoreFloor({ span: 7.2, width: 1.2, thickness: 0.2, area: 1200 })!;
    expect(f.view.target[0]).toBeCloseTo(3.6, 6);
    expect(f.view.yaw).toBeGreaterThan(0.6);
    expect(f.view.yaw).toBeLessThan(Math.PI / 2);
    expect(f.view.dist).toBeLessThanOrEqual(15);
  });

  it("has nothing to draw without a span, a count or an area", () => {
    expect(layoutHollowCoreFloor({ width: 1.2, thickness: 0.2 })).toBeNull();
    expect(layoutGeneric({ values: {}, mapping: {}, form: "hollow_core" }).pieces).toEqual([]);
  });

  it("is what the generic picture draws for the hollow-core form, painted by its own slots on a neutral ground", () => {
    const m = layoutGeneric({
      values: { s: 6, w: 0.6, t: 0.2, n: 4 }, mapping: { length: "s", width: "w", height: "t", count: "n" }, form: "hollow_core",
      lines: [{ code: "n_slabs", uom: "nr", description: "Slabs", cost_total: 0 }],
    });
    expect(m.pieces.filter((p) => p.code === "HC")).toHaveLength(4);
    expect(m.pieces.find((p) => p.code === "HC")?.slot).toBe("slab");
    expect(m.pieces.find((p) => p.code === "HC")?.lines).toEqual(["n_slabs"]);
    expect(m.pieces.find((p) => p.code === "BM")?.slot).toBe("frame");
    expect(m.ground).toBe("ground_paving");
    expect(m.view).toBeDefined();
    expect(m.illustrative).toBe(true);
  });
});
