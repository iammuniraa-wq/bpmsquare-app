import { describe, expect, it } from "vitest";
import { layoutEarthworks } from "@/lib/estimator/geometry";
import { blendModels, changedPart, groundSlabs, labelScale, tweenPose } from "./liveScene";

const lay = (v: Record<string, unknown>) => layoutEarthworks({ values: { exc_m3: 500, soil_type: "sand", backfill_m3: 100, import_fill_m3: 0, dump_km: 15, ...v }, swell: 1.25 });

describe("live scene helpers", () => {
  it("blends sizes between two models and ends on the new one", () => {
    const a = lay({});
    const b = lay({ exc_m3: 5000 });
    const mid = blendModels(a, b, 0.5);
    expect(mid.site!.hole[0]).toBeGreaterThan(a.site!.hole[0]);
    expect(mid.site!.hole[0]).toBeLessThan(b.site!.hole[0]);
    expect(mid.pieces.map((p) => p.id)).toEqual(b.pieces.map((p) => p.id));
    expect(blendModels(a, b, 1)).toBe(b);
  });

  it("a piece that is new grows in from the ground", () => {
    const a = lay({});
    const b = lay({ import_fill_m3: 200 });
    const heap = blendModels(a, b, 0.25).pieces.find((p) => p.code === "IF")!;
    const end = b.pieces.find((p) => p.code === "IF")!;
    expect(heap.dims.h).toBeCloseTo(end.dims.h * 0.25);
    expect(heap.pos[1] - heap.dims.h / 2).toBeCloseTo(0);
  });

  it("names the part a changed input belongs to", () => {
    expect(changedPart(lay({}), lay({ exc_m3: 900 }))).toBe("earthworks");
    expect(changedPart(lay({}), lay({}))).toBeNull();
  });

  it("a tween moves and scales the mesh built for the final size, and ends exactly on it", () => {
    const a = lay({});
    const b = lay({ exc_m3: 5000 });
    const oldFloor = a.pieces.find((p) => p.id === "PT-01")!;
    const floor = b.pieces.find((p) => p.id === "PT-01")!;
    const start = tweenPose(oldFloor, floor, 0);
    expect(start.scale[0]).toBeCloseTo(oldFloor.dims.w / floor.dims.w);
    expect(start.pos).toEqual(oldFloor.pos);
    const end = tweenPose(oldFloor, floor, 1);
    expect(end.scale).toEqual([1, 1, 1]);
    expect(end.pos).toEqual(floor.pos);
    // A piece the last model did not have grows from its own base.
    const born = tweenPose(undefined, floor, 0.5);
    expect(born.scale).toEqual([1, 0.5, 1]);
    expect(born.pos[1] - (floor.dims.h * 0.5) / 2).toBeCloseTo(floor.pos[1] - floor.dims.h / 2);
  });

  it("the ground is four slabs that leave exactly the hole open", () => {
    const site = lay({ exc_m3: 62400 }).site!;
    const slabs = groundSlabs(site, 1000);
    expect(slabs).toHaveLength(4);
    const area = slabs.reduce((s, q) => s + q.sx * q.sz, 0);
    expect(area).toBeCloseTo(2000 * 2000 - site.hole[0] * site.hole[1], 3);
    for (const q of slabs) expect(q.th).toBeCloseTo(site.depth + 1);
  });

  it("a caption keeps its pixel height", () => {
    const [w, h] = labelScale({ aspect: 4, quiet: false }, 520, 38);
    expect(w / h).toBeCloseTo(4);
    expect(h).toBeGreaterThan(0.02);
    expect(h).toBeLessThan(0.06);
  });
});
