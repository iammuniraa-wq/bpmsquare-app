// A precast hollow-core slab as one extruded cross-section: the keyed side edges that take the joint grout, and the cores running the
// full span, open at both ends. Every slab of a floor has the same section, so all of them share one geometry (and one outline).

import * as THREE from "three";
import type { Piece, PieceCores } from "@/lib/estimator/geometry";
import { addPart, EDGE_COLOUR, edgeMaterial, sharedGeo } from "./meshKit";
import type { BuildCtx } from "./meshKit";

/** Segments per quarter of a core's round end: 15 degree steps stay under the outline's crease angle, so a core wall draws no lines. */
const CURVE_SEGMENTS = 6;

/** The cross-section, `width` across (shape x) and `depth` high (shape y), centred on the origin, with the cores as holes. */
export function hollowCoreSection(width: number, depth: number, cores: PieceCores): THREE.Shape {
  const b = width / 2;
  const h = depth;
  const y0 = -h / 2;
  const k = Math.min(0.018, 0.08 * h);
  const c = Math.min(0.006, h * 0.03);
  // The right side from the soffit up: a full-width bottom lip, the key recess, then the face up to a small top chamfer.
  const right: [number, number][] = [
    [b - c, y0], [b, y0 + c], [b, y0 + 0.25 * h], [b - k, y0 + 0.33 * h], [b - k, y0 + 0.55 * h],
    [b - 0.5 * k, y0 + 0.62 * h], [b - 0.5 * k, h / 2 - c], [b - 0.5 * k - c, h / 2],
  ];
  const outline = [...right, ...right.slice().reverse().map(([x, y]) => [-x, y] as [number, number])];
  const shape = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y)));

  for (let i = 0; i < cores.n; i++) shape.holes.push(coreOutline(new THREE.Path(), cores, i, 0));
  return shape;
}

/** Core `i` as a circle, or a stadium when it is taller than wide, `inset` metres smaller all round. */
function coreOutline<T extends THREE.Path>(p: T, cores: PieceCores, i: number, inset: number): T {
  const cx = (i - (cores.n - 1) / 2) * cores.pitch;
  const r = cores.w / 2 - inset;
  const straight = Math.max(0, cores.h - cores.w);
  if (straight < 1e-4) p.absarc(cx, 0, r, 0, Math.PI * 2, false);
  else {
    p.absarc(cx, straight / 2, r, 0, Math.PI, false);
    p.absarc(cx, -straight / 2, r, Math.PI, Math.PI * 2, false);
  }
  return p;
}

/** A void reads as a void only when it is dark inside; a few centimetres at each end stay lit, as daylight reaches that far in. */
const LINER_INSET_M = 0.003;
const LINER_LIT_END_M = 0.05;
const CORE_VOID = "#30353b";

/**
 * The inside of the cores: their walls only (no end caps), a hair inside the slab's own core walls and facing the core's axis, so
 * they are what is seen looking into a core. Null for a slab with no cores.
 */
export function coreLinerGeometry(span: number, cores: PieceCores): THREE.BufferGeometry | null {
  const len = span - 2 * LINER_LIT_END_M;
  if (cores.n === 0 || len <= 0) return null;
  const shapes = Array.from({ length: cores.n }, (_, i) => coreOutline(new THREE.Shape(), cores, i, LINER_INSET_M));
  const full = new THREE.ExtrudeGeometry(shapes, { depth: len, bevelEnabled: false, curveSegments: CURVE_SEGMENTS });
  // Each shape adds its own cap group (0) and wall group (1); only the walls are kept.
  const walls = full.groups.filter((gr) => gr.materialIndex === 1);
  const total = walls.reduce((n, w) => n + w.count, 0);
  const g = new THREE.BufferGeometry();
  for (const name of ["position", "normal", "uv"] as const) {
    const a = full.getAttribute(name) as THREE.BufferAttribute;
    const out = new Float32Array(total * a.itemSize);
    let o = 0;
    for (const w of walls) {
      for (let v = 0; v < w.count; v++, o++) {
        // Swapping the last two corners of every triangle turns its front to the core's axis.
        const src = w.start + (v % 3 === 1 ? v + 1 : v % 3 === 2 ? v - 1 : v);
        for (let c = 0; c < a.itemSize; c++) out[o * a.itemSize + c] = a.array[src * a.itemSize + c] * (name === "normal" ? -1 : 1);
      }
    }
    g.setAttribute(name, new THREE.BufferAttribute(out, a.itemSize));
  }
  full.dispose();
  g.translate(0, 0, -len / 2);
  g.rotateY(Math.PI / 2);
  return g;
}

/** The slab along x: `span` long, centred, with UVs in metres (the extrusion's own UVs are its coordinates). */
export function hollowCoreGeometry(span: number, width: number, depth: number, cores: PieceCores): THREE.ExtrudeGeometry {
  const g = new THREE.ExtrudeGeometry(hollowCoreSection(width, depth, cores), { depth: span, bevelEnabled: false, curveSegments: CURVE_SEGMENTS });
  g.translate(0, 0, -span / 2);
  g.rotateY(Math.PI / 2);
  return g;
}

export function buildHollowCoreSlab(g: THREE.Group, piece: Piece, ctx: BuildCtx, slot: string): void {
  const { w: span, h: depth, t: width } = piece.dims;
  const cores = piece.cores ?? { n: 0, w: 0, h: 0, pitch: 0 };
  const key = `hc:${span}:${width}:${depth}:${cores.n}:${cores.w}:${cores.h}:${cores.pitch}`;
  const geo = sharedGeo(ctx, key, () => hollowCoreGeometry(span, width, depth, cores));
  const mesh = addPart(g, ctx, geo, { mark: piece.id, slot, def: "concrete_precast" });
  const liner = sharedGeo(ctx, `${key}:liner`, () => coreLinerGeometry(span, cores) ?? new THREE.BufferGeometry());
  if (liner.getAttribute("position")) addPart(g, ctx, liner, { mark: piece.id, slot: null, def: CORE_VOID, noTint: true, cast: false });
  if (!ctx.detail) return;
  // The rims of the cores and the joint key read at the slab ends only with an outline; the extrusion is not indexed, so
  // mergeGroupParts does not draw one for it.
  const lines = new THREE.LineSegments(sharedGeo(ctx, `${key}:edges`, () => new THREE.EdgesGeometry(geo, 20)), edgeMaterial(ctx, EDGE_COLOUR));
  lines.raycast = () => {};
  mesh.add(lines);
}
