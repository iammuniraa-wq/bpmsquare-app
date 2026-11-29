import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { pictureFor } from "@/components/estimator/workspace/picture";
import { EXCAVATION_STARTER } from "@/lib/estimator/starterTemplatesCivil";
import { WASTEWATER_PLANT_STARTER } from "@/lib/estimator/starterTemplatesWastewater";
import type { Piece } from "@/lib/estimator/geometry";
import { Parts } from "./equipmentParts";
import { SITE_SHAPES } from "./siteShapes";
import { isProc, procSpec, PROC_KEYS } from "./proceduralTextures";

const model = (t: typeof EXCAVATION_STARTER, over: Record<string, unknown> = {}) => {
  const defaults = Object.fromEntries(t.inputs.map((i) => [i.key, i.default]));
  return pictureFor({ geometry: null, inputs: t.inputs, visual: null, rates: t.rates } as never, null, { ...defaults, ...over } as never, []).model!;
};
const models = [
  model(EXCAVATION_STARTER), model(EXCAVATION_STARTER, { soil_type: "clay", import_fill_m3: 400 }), model(EXCAVATION_STARTER, { soil_type: "rock", exc_m3: 20000 }),
  model(WASTEWATER_PLANT_STARTER), model(WASTEWATER_PLANT_STARTER, { tanks_n: 40, hdpe_area_m2: 12000, hdpe_thk: "t15", repl_fill: "crushed" }),
];

/** Draws a piece the way the viewer does and returns its meshes, with one plain material per surface asked for. */
function draw(piece: Piece): THREE.Group {
  const mats = new Map<string, THREE.Material>();
  const get = (v: string) => { let m = mats.get(v); if (!m) { m = new THREE.MeshBasicMaterial(); mats.set(v, m); } return m; };
  const parts = new Parts();
  SITE_SHAPES[piece.item!](parts, piece.dims, { body: get(piece.colour ?? "#ccc"), c: get, glass: get("glass"), metal: get("metal") }, piece.spec ?? {});
  return parts.build(piece.id);
}

describe("site shapes", () => {
  it("every surface a site picture asks for is one the viewer can paint", () => {
    for (const m of models) for (const p of m.pieces) for (const v of [p.colour, p.cap]) {
      if (v && isProc(v)) expect(procSpec(v), v).not.toBeNull();
    }
    expect(procSpec(models[0].site!.ground)).not.toBeNull();
    expect(procSpec("proc:nothing")).toBeNull();
    expect(PROC_KEYS).toContain("water");
  });

  it("every item a site picture places has a drawing", () => {
    for (const m of models) for (const p of m.pieces) if (p.kind === "equip") expect(Object.keys(SITE_SHAPES), p.item).toContain(p.item);
  });

  it("each item is drawn as a few meshes with finite geometry, whatever it holds", () => {
    for (const m of [models[0], models[2], models[4]]) for (const p of m.pieces) {
      if (p.kind !== "equip") continue;
      const g = draw(p);
      // One mesh per material: forty tanks or eighty liner strips still cost a handful of draw calls.
      expect(g.children.length, p.item).toBeGreaterThan(0);
      expect(g.children.length, p.item).toBeLessThanOrEqual(8);
      g.traverse((o) => {
        const geo = (o as THREE.Mesh).geometry;
        if (!geo) return;
        const pos = geo.attributes.position.array as ArrayLike<number>;
        for (let i = 0; i < pos.length; i += 97) expect(Number.isFinite(pos[i])).toBe(true);
        expect(geo.attributes.uv).toBeDefined();
        expect(geo.attributes.normal).toBeDefined();
        geo.dispose();
      });
    }
  }, 30_000);

  it("the whole plant stays inside the triangle budget", () => {
    let tris = 0;
    for (const p of models[4].pieces) {
      if (p.kind !== "equip") { tris += 12; continue; }
      draw(p).traverse((o) => {
        const geo = (o as THREE.Mesh).geometry;
        if (!geo) return;
        tris += (geo.index ? geo.index.count : geo.attributes.position.count) / 3;
        geo.dispose();
      });
    }
    expect(tris).toBeLessThan(120_000);
  }, 30_000);
});
