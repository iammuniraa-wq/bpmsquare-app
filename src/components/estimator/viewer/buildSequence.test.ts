import { describe, expect, it } from "vitest";
import { BUILD_CAP_MS, DROP_FROM_M, buildCaption, motionAt, motionFor, planBuild } from "./buildSequence";
import { layoutHollowCoreFloor } from "@/lib/estimator/geometry/hollowCoreFloor";
import { getGeometry } from "@/lib/estimator/geometry";
import type { Piece } from "@/lib/estimator/geometry";

const floor = (count: number) => layoutHollowCoreFloor({ span: 7.2, width: 1.2, thickness: 0.265, count, topping: 0.05 })!;

describe("the build-up", () => {
  it("raises columns, pours a thin wide layer and lowers everything else", () => {
    const f = floor(24);
    const kinds = (code: string) => new Set(f.pieces.filter((p) => p.code === code).map(motionFor));
    expect(kinds("CL")).toEqual(new Set(["rise"]));
    expect(kinds("BM")).toEqual(new Set(["drop"]));
    expect(kinds("HC")).toEqual(new Set(["drop"]));
    expect(kinds("TP")).toEqual(new Set(["pour"]));
  });

  it("goes step by step, and inside a step one piece after another in the model's order", () => {
    const f = floor(24);
    const plan = planBuild(f.pieces);
    expect(plan.items).toHaveLength(f.pieces.length);
    for (let i = 1; i < plan.items.length; i++) {
      const a = plan.items[i - 1], b = plan.items[i];
      expect(b.step).toBeGreaterThanOrEqual(a.step);
      expect(b.start).toBeGreaterThanOrEqual(a.start);
      // A step starts only once the one before it has finished.
      if (b.step > a.step) expect(b.start).toBeGreaterThanOrEqual(Math.max(...plan.items.filter((x) => x.step === a.step).map((x) => x.start + x.dur)));
    }
    const slabs = plan.items.filter((it) => f.pieces[it.index].code === "HC");
    // Laid from the camera's side across the bay.
    expect(slabs.map((it) => f.pieces[it.index].pos[2])).toEqual([...slabs.map((it) => f.pieces[it.index].pos[2])].sort((x, y) => y - x));
    expect(slabs[1].start - slabs[0].start).toBeGreaterThan(80);
  });

  it("takes about 6 to 10 s for a typical floor and never longer than the cap, however many pieces", () => {
    const typical = planBuild(floor(24).pieces).total;
    expect(typical).toBeGreaterThan(6000);
    expect(typical).toBeLessThanOrEqual(BUILD_CAP_MS);
    expect(planBuild(floor(40).pieces).total).toBeLessThanOrEqual(BUILD_CAP_MS);
    const villa = getGeometry("precast_villa")!.layout({});
    expect(villa.ok && planBuild(villa.model.pieces).total).toBeLessThanOrEqual(BUILD_CAP_MS);
    const many = Array.from({ length: 600 }, (_, i) => ({ kind: (i % 3 === 0 ? "col" : "panel") as Piece["kind"], step: 1 + (i % 15), dims: { w: 3, h: 3, t: 0.2 } }));
    expect(planBuild(many).total).toBeLessThanOrEqual(BUILD_CAP_MS);
    const few: Pick<Piece, "kind" | "step" | "dims">[] = [{ kind: "box", step: 1, dims: { w: 1, h: 1, t: 1 } }];
    expect(planBuild(few).total).toBe(900);
    expect(planBuild([]).total).toBe(0);
  });

  it("lowers a piece from above, lands it with a small settle and leaves it at rest", () => {
    expect(motionAt("drop", 0).lift).toBeCloseTo(DROP_FROM_M, 6);
    expect(motionAt("drop", 0.8).lift).toBeCloseTo(0, 6);
    expect(motionAt("drop", 0.9).lift).toBeGreaterThan(0);
    expect(motionAt("drop", 0.9).lift).toBeLessThan(0.05);
    expect(motionAt("drop", 1)).toEqual({ lift: expect.closeTo(0, 6), grow: 1 });
    expect(motionAt("rise", 0).grow).toBeLessThan(0.01);
    expect(motionAt("rise", 1).grow).toBe(1);
    expect(motionAt("pour", 0.5).grow).toBeCloseTo(0.5, 6);
    expect(motionAt("pour", 2).grow).toBe(1);
  });

  it("captions the step, counting the pieces when there are more than three", () => {
    const f = floor(24);
    const plan = planBuild(f.pieces);
    const slabs = plan.items.filter((it) => f.pieces[it.index].code === "HC");
    expect(buildCaption(plan, -1, f.step_names)).toBeNull();
    expect(buildCaption(plan, 0, f.step_names)?.text).toBe("Columns: 1 of 12");
    expect(buildCaption(plan, slabs[6].start, f.step_names)).toEqual({ step: 3, text: "Hollow-core slabs: 7 of 24" });
    const beams = plan.items.find((it) => f.pieces[it.index].code === "BM")!;
    expect(buildCaption(plan, beams.start, f.step_names)?.text).toBe("Bearing beams");
    expect(buildCaption(plan, plan.total, f.step_names)?.text).toBe("Topping");
  });
});
