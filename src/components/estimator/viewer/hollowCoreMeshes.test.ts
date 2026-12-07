import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { hollowCoreProfile } from "@/lib/estimator/geometry/hollowCoreFloor";
import { coreLinerGeometry, hollowCoreGeometry, hollowCoreSection } from "./hollowCoreMeshes";

describe("the hollow-core slab mesh", () => {
  it("has one hole per core, inside the section", () => {
    const cores = hollowCoreProfile(1.2, 0.265);
    const shape = hollowCoreSection(1.188, 0.265, cores);
    expect(shape.holes).toHaveLength(cores.n);
    for (const h of shape.holes) {
      for (const p of h.getPoints(6)) {
        expect(Math.abs(p.x)).toBeLessThan(1.188 / 2);
        expect(Math.abs(p.y)).toBeLessThan(0.265 / 2);
      }
    }
  });

  it("runs along x for the span, across z for the width, and is the thickness deep", () => {
    const g = hollowCoreGeometry(7.2, 1.188, 0.2, hollowCoreProfile(1.2, 0.2));
    g.computeBoundingBox();
    const s = g.boundingBox!.getSize(new THREE.Vector3());
    expect(s.x).toBeCloseTo(7.2, 4);
    expect(s.z).toBeCloseTo(1.188, 4);
    expect(s.y).toBeCloseTo(0.2, 4);
    expect(g.boundingBox!.getCenter(new THREE.Vector3()).length()).toBeLessThan(1e-6);
  });

  it("lines every core inside, with no end caps, its faces turned to the core's axis", () => {
    const cores = hollowCoreProfile(1.2, 0.2);
    const g = coreLinerGeometry(7.2, cores)!;
    g.computeBoundingBox();
    const s = g.boundingBox!.getSize(new THREE.Vector3());
    expect(s.x).toBeLessThan(7.2);
    expect(s.x).toBeGreaterThan(7);
    // Spread over all the cores, not just the first.
    expect(s.z).toBeCloseTo((cores.n - 1) * cores.pitch + cores.w - 0.006, 3);
    // No cap: no normal points along the span.
    const n = g.getAttribute("normal");
    for (let i = 0; i < n.count; i++) expect(Math.abs(n.getX(i))).toBeLessThan(1e-6);
    // Inward: from a wall vertex, the normal points back toward its core's centre line (y = 0 for a round core).
    const p = g.getAttribute("position");
    let inward = 0;
    for (let i = 0; i < p.count; i++) if (p.getY(i) * n.getY(i) < 0) inward++;
    expect(inward).toBeGreaterThan(p.count * 0.8);
    expect(coreLinerGeometry(7.2, { n: 0, w: 0, h: 0, pitch: 0 })).toBeNull();
  });
});
