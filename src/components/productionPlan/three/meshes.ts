// The solid things: a precast panel with its bevel, true openings and lifting loops, and a hollow-core slab with its cores and strands. Takes the three.js module and
// the shared materials as arguments (the engine imports three on the client only). Geometry is cached by shape with a bounded LRU; thrown-away geometry is disposed.

import type * as THREE from "three";
import { coreGeometry, hashOf, knownShape, LruCache, panelCuts, shapeKey, slabDrawLength, strandXs, type Look3D } from "./shapes";

export type T3 = typeof THREE;

export type Mats = {
  face: THREE.MeshStandardMaterial;
  /** Three variants of the cut face, so slabs do not all end the same. */
  cuts: THREE.MeshStandardMaterial[];
  steel: THREE.MeshStandardMaterial;
  wood: THREE.MeshStandardMaterial;
  coreWall: THREE.Texture | null;
};

export type PieceObject = {
  group: THREE.Group;
  /** Metres: panel width and height, or slab length (drawn) and thickness. */
  w: number; h: number;
  kind: "panel" | "slab";
};

export const GEOMETRY_CACHE = 300;
const BEVEL_M = 0.012;

const wallKey = (wMm: number, hMm: number, tMm: number, openings: Look3D["openings"]) =>
  `wall|${wMm}|${hMm}|${tMm}|${(openings ?? []).map((o) => `${o.x},${o.y},${o.w},${o.h}`).join(";")}`;

export type MeshKit = ReturnType<typeof createMeshKit>;

export function createMeshKit(T: T3, mats: Mats) {
  const geos = new LruCache<THREE.BufferGeometry>(GEOMETRY_CACHE, (g) => g.dispose());
  const edges = new LruCache<THREE.BufferGeometry>(GEOMETRY_CACHE, (g) => g.dispose());
  const loop = new T.TorusGeometry(0.085, 0.012, 12, 28, Math.PI);
  const dunnage = new T.BoxGeometry(0.14, 0.1, 0.62);
  const rail = new T.BoxGeometry(1.5, 0.1, 0.12);
  const strand = new T.CylinderGeometry(0.0062, 0.0062, 0.05, 14);
  const liner = new T.CylinderGeometry(1, 1, 1, 40, 1, true);
  const disc = new T.CircleGeometry(1, 32);
  const linerMat = new T.MeshBasicMaterial({ map: mats.coreWall, side: T.BackSide });
  const voidMat = new T.MeshBasicMaterial({ color: "#080808" });

  const mesh = (g: THREE.BufferGeometry, m: THREE.Material | THREE.Material[]) => {
    const x = new T.Mesh(g, m);
    x.castShadow = x.receiveShadow = true;
    return x;
  };
  const shift = (g: THREE.BufferGeometry, n: number) => {
    const u = g.attributes.uv, a = (n % 13) * 0.37, b = (n % 7) * 0.61;
    for (let i = 0; i < u.count; i++) u.setXY(i, u.getX(i) + a, u.getY(i) + b);
    return g;
  };

  /** The panel outline: doors are notches in the bottom edge, windows are holes. Millimetres in, metres out; centred on x, standing on y = 0. */
  function wallGeometry(wMm: number, hMm: number, tMm: number, openings: Look3D["openings"]): THREE.BufferGeometry {
    const key = wallKey(wMm, hMm, tMm, openings);
    const hit = geos.get(key);
    if (hit) return hit;
    const cuts = panelCuts(wMm, hMm, openings), W = wMm / 1000, H = hMm / 1000, t = tMm / 1000, b = Math.min(BEVEL_M, t / 4);
    const S = new T.Shape();
    let cx = 0;
    const to = (x: number, y: number) => { S.lineTo(x, y); cx = x; };
    S.moveTo(0, 0);
    for (const d of cuts.doors) {
      const x0 = d.x / 1000, x1 = (d.x + d.w) / 1000;
      if (x0 > cx + 1e-6) to(x0, 0);
      S.lineTo(x0, d.h / 1000); S.lineTo(x1, d.h / 1000); S.lineTo(x1, 0); cx = x1;
    }
    if (W > cx + 1e-6) to(W, 0);
    S.lineTo(W, H); S.lineTo(0, H); S.closePath();
    for (const o of cuts.windows) {
      const q = new T.Path(), x = o.x / 1000, y = o.y / 1000, w = o.w / 1000, h = o.h / 1000;
      q.moveTo(x, y); q.lineTo(x, y + h); q.lineTo(x + w, y + h); q.lineTo(x + w, y); q.closePath();
      S.holes.push(q);
    }
    const g = new T.ExtrudeGeometry(S, { depth: Math.max(0.001, t - 2 * b), bevelEnabled: true, bevelSize: b, bevelThickness: b, bevelOffset: -b, bevelSegments: 1 });
    g.translate(-W / 2, 0, -t / 2 + b);
    return geos.set(key, shift(g, hashOf(key)));
  }

  /** The slab cross-section (keyed edges, as the real section) with its cores as holes, extruded to `length`; end faces take the cut material, the lengths the face material. */
  function slabGeometry(length: number, tMm: number): THREE.BufferGeometry {
    const key = `slab|${length}|${tMm}`;
    const hit = geos.get(key);
    if (hit) return hit;
    const t = tMm / 1000, c = coreGeometry(tMm), S = new T.Shape();
    S.moveTo(-0.6, 0); S.lineTo(0.6, 0); S.lineTo(0.6, t * 0.3); S.lineTo(0.575, t * 0.45); S.lineTo(0.575, t * 0.7); S.lineTo(0.592, t);
    S.lineTo(-0.592, t); S.lineTo(-0.575, t * 0.7); S.lineTo(-0.575, t * 0.45); S.lineTo(-0.6, t * 0.3); S.closePath();
    for (let i = 0; i < c.n; i++) {
      const x = c.x0 + c.pitch * i;
      S.holes.push(new T.Path(Array.from({ length: 48 }, (_, j) => new T.Vector2(x + c.rx * Math.cos(-j * Math.PI / 24 + 0.03 * (i + 1)), c.cy + c.ry * Math.sin(-j * Math.PI / 24 + 0.03 * (i + 1))))));
    }
    const g = new T.ExtrudeGeometry(S, { depth: length, bevelEnabled: false, curveSegments: 26 });
    g.translate(0, 0, -length);
    return geos.set(key, g);
  }

  /** The outline lines of a panel, cached with the panel's geometry. */
  function wallEdges(wMm: number, hMm: number, tMm: number, openings: Look3D["openings"]): THREE.BufferGeometry {
    const key = wallKey(wMm, hMm, tMm, openings);
    return edges.get(key) ?? edges.set(key, new T.EdgesGeometry(wallGeometry(wMm, hMm, tMm, openings), 40));
  }

  /** A panel as it stands: loops at the top and timber under it. */
  function panelObject(wMm: number, hMm: number, tMm: number, openings: Look3D["openings"]): PieceObject {
    const g = new T.Group(), W = wMm / 1000, H = hMm / 1000;
    g.add(mesh(wallGeometry(wMm, hMm, tMm, openings), mats.face));
    for (const x of [-0.27, 0.27]) {
      const l = mesh(loop, mats.steel); l.position.set(W * x, H - 0.005, 0); g.add(l);
      const w = mesh(dunnage, mats.wood); w.position.set(W * x, -0.05, 0); g.add(w);
    }
    return { group: g, w: W, h: H, kind: "panel" };
  }

  /** A slab end-on to the camera: the cores read as deep voids, strands stick out of the end face, timber carries it. */
  function slabObject(lengthM: number, tMm: number, strands: number | null, key: string): PieceObject {
    const L = slabDrawLength(lengthM), t = tMm / 1000, c = coreGeometry(tMm), g = new T.Group();
    const cut = mats.cuts[hashOf(key) % mats.cuts.length];
    g.add(mesh(slabGeometry(L, tMm), [cut, mats.face]));
    const Lc = Math.min(L, 1.5);
    for (let i = 0; i < c.n; i++) {
      const x = c.x0 + c.pitch * i;
      const w = new T.Mesh(liner, linerMat);
      w.rotation.x = Math.PI / 2; w.scale.set(c.rx * 0.995, Lc, c.ry * 0.995); w.position.set(x, c.cy, -Lc / 2 - 0.002);
      g.add(w);
      const e = new T.Mesh(disc, voidMat);
      e.scale.set(c.rx, c.ry, 1); e.position.set(x, c.cy, -Lc - 0.002);
      g.add(e);
    }
    for (const sx of strandXs(strands)) {
      const s = mesh(strand, mats.steel);
      s.rotation.x = Math.PI / 2; s.position.set(sx, 0.021, 0.017);
      g.add(s);
    }
    for (const z of [-0.5, -L + 0.5]) { const w = mesh(rail, mats.wood); w.position.set(0, -0.05, z); g.add(w); }
    return { group: g, w: L, h: t, kind: "slab" };
  }

  /** The object for a look, or null when too little is known to draw it to scale. */
  function pieceObject(look: Look3D): PieceObject | null {
    const k = knownShape(look);
    if (!k) return null;
    if (k.kind === "panel") return panelObject(Math.round(k.w * 1000), Math.round(k.h * 1000), Math.round(k.t * 1000), look.openings);
    return slabObject(k.length, Math.round(k.t * 1000), look.strands, shapeKey(look));
  }

  return {
    wallGeometry, wallEdges, pieceObject, mesh,
    dispose() { geos.clear(); edges.clear(); for (const g of [loop, dunnage, rail, strand, liner, disc]) g.dispose(); linerMat.dispose(); voidMat.dispose(); },
  };
}
