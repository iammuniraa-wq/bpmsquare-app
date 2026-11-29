import { describe, expect, it } from "vitest";
import { layoutEarthworks } from "@/lib/estimator/geometry";
import { blendModels, changedPart, gridLines, labelScale } from "./liveScene";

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

  it("the grid never crosses the hole and stays bounded", () => {
    const site = lay({ exc_m3: 1_000_000 }).site!;
    const g = gridLines(site);
    expect(g.length % 6).toBe(0);
    expect(g.length).toBeLessThan(20000);
    for (let i = 0; i < g.length; i += 6) {
      const midX = (g[i] + g[i + 3]) / 2;
      const midZ = (g[i + 2] + g[i + 5]) / 2;
      expect(Math.abs(midX) < site.hole[0] / 2 - 0.01 && Math.abs(midZ) < site.hole[1] / 2 - 0.01).toBe(false);
    }
  });

  it("a caption keeps its pixel height", () => {
    const [w, h] = labelScale({ aspect: 4, quiet: false }, 520, 38);
    expect(w / h).toBeCloseTo(4);
    expect(h).toBeGreaterThan(0.02);
    expect(h).toBeLessThan(0.06);
  });
});
