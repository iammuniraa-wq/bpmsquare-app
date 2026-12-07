// The "hollow_core" form of the picture built from the inputs (generic.ts): precast hollow-core slabs laid side by side, each one
// span long, a slab width wide and a thickness deep, with their cores running the full length, bearing on a precast beam at each
// end that stands on columns, and the topping (when there is one) as a thin layer on top. Pure: no three.js, no I/O. The viewer
// draws exactly these pieces; the cross-section of each slab comes from hollowCoreProfile().
//
// Axes as everywhere: x along the span, z across the floor, y up; the origin is the centre of the floor at ground level.

import type { DesignSlot, ModelView, Piece, PieceCodeInfo, PieceCores, Vec3 } from "./types";

export const HC_FAMILIES: readonly PieceCodeInfo[] = [
  { code: "HC", label: "Hollow-core slabs" },
  { code: "BM", label: "Bearing beams" },
  { code: "CL", label: "Columns" },
  { code: "TP", label: "Topping" },
];

export const HC_SLOTS: readonly DesignSlot[] = [
  { key: "slab", label: "Slabs", default: "concrete_precast" },
  { key: "frame", label: "Beams and columns", default: "concrete_smooth" },
  { key: "topping", label: "Topping", default: "concrete_topping" },
];

/** More slabs than this are not drawn (a big floor stays quick on a phone); the warning says how many there are. */
export const MAX_HC_SLABS = 40;
export const HC_DEFAULT_WIDTH_M = 1.2;
export const HC_DEFAULT_THICKNESS_M = 0.2;
export const HC_DEFAULT_SPAN_M = 7.2;
/** The longitudinal joint between two slabs (grouted on site). */
export const HC_JOINT_M = 0.012;
export const COLUMN_HEIGHT_M = 3;
export const BEAM_WIDTH_M = 0.4;
export const BEAM_DEPTH_M = 0.5;
export const COLUMN_SIDE_M = 0.4;
/** How far a slab end sits on its beam. */
export const BEARING_M = 0.1;
const COLUMN_SPACING_M = 6;

/** Solid concrete kept at each side of a slab for the joint key. */
const EDGE_WEB_M = 0.04;
const MIN_WEB_M = 0.025;
const DP = 4;
const r4 = (x: number): number => Math.round(x * 10 ** DP) / 10 ** DP;
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/**
 * The cores of a slab `width` wide and `thickness` deep (metres). The flanges above and below a core are about an eighth of the
 * depth (never under 25 mm), a core is as tall as what is left and at most 0.1 m + 0.2 x depth wide (so a deep slab has tall,
 * stadium-shaped cores, as the real ones do), and as many fit across as leave a web of at least 25 mm and 40 mm of solid edge.
 * That gives 9 cores in a 1.2 m x 150 mm slab, 6 in 200 mm, 5 in 320 mm and 3 in a 0.6 m slab: indicative, not a product's exact section.
 */
export function hollowCoreProfile(width: number, thickness: number): PieceCores {
  const w = clamp(width, 0.3, 2.4);
  const t = clamp(thickness, 0.08, 0.6);
  const flange = Math.max(0.025, 0.13 * t);
  const coreH = t - 2 * flange;
  const coreW = Math.min(coreH, 0.1 + 0.2 * t);
  const web = Math.max(MIN_WEB_M, 0.18 * coreW);
  const usable = w - 2 * EDGE_WEB_M;
  const n = Math.max(1, Math.floor((usable + web) / (coreW + web)));
  // This pitch keeps every inner web at least `web` and the outer cores inside the edge webs.
  return { n, w: r4(coreW), h: r4(coreH), pitch: r4((usable + web) / n) };
}

/** Share of the slab's cross-section the cores take (a stadium is a rectangle plus a circle). */
export function voidRatio(width: number, thickness: number, c: PieceCores): number {
  const r = c.w / 2;
  const core = c.w * Math.max(0, c.h - c.w) + Math.PI * r * r;
  return Math.min(0.7, (c.n * core) / Math.max(1e-9, width * thickness));
}

/** The slab count the template's own rule gives: the count when there is one, else the area over one slab, rounded up. */
export function slabCount(span: number, width: number, count?: number, area?: number): number {
  if (count !== undefined && count > 0) return Math.max(1, Math.round(count));
  if (area !== undefined && area > 0) return Math.max(1, Math.ceil(Math.round((area / (span * width)) * 10 ** DP) / 10 ** DP));
  return 1;
}

export type HollowCoreArgs = {
  /** Span, metres. */
  span?: number;
  /** Slab width, metres. */
  width?: number;
  /** Slab depth, metres. */
  thickness?: number;
  count?: number;
  /** Floor area, m2. */
  area?: number;
  /** Topping depth, metres; absent or 0 = none. */
  topping?: number;
};

export type HollowCoreFloor = {
  pieces: Piece[];
  w: number;
  d: number;
  step_names: string[];
  warnings: string[];
  view: ModelView;
  /** Slabs the inputs give (the drawing shows at most MAX_HC_SLABS of them). */
  slabs: number;
};

/** The pieces of the floor, or null when nothing gives it a size (no span, no count and no area). */
export function layoutHollowCoreFloor(a: HollowCoreArgs): HollowCoreFloor | null {
  if (a.span === undefined && a.count === undefined && a.area === undefined) return null;
  const warnings: string[] = [];
  const width = clamp(a.width ?? HC_DEFAULT_WIDTH_M, 0.3, 2.4);
  const thk = clamp(a.thickness ?? HC_DEFAULT_THICKNESS_M, 0.08, 0.6);
  const span = clamp(a.span ?? (a.area !== undefined ? Math.min(12, Math.sqrt(a.area)) : HC_DEFAULT_SPAN_M), 1, 30);
  if (a.span === undefined) warnings.push(`No span given: the slabs are drawn ${r4(span)} m long.`);
  const slabs = slabCount(span, width, a.count, a.area);
  const n = Math.min(slabs, MAX_HC_SLABS);
  if (slabs > n) warnings.push(`Only ${n} of the ${slabs} slabs are drawn.`);
  const topping = a.topping !== undefined && a.topping > 0 ? clamp(a.topping, 0.01, 0.3) : 0;

  const cores = hollowCoreProfile(width, thk);
  const solid = 1 - voidRatio(width, thk, cores);
  const floorW = n * width;
  const beamTop = COLUMN_HEIGHT_M + BEAM_DEPTH_M;
  const slabY = beamTop + thk / 2;
  const beamX = span / 2 - BEARING_M + BEAM_WIDTH_M / 2;
  const beamLen = floorW + BEAM_WIDTH_M;

  const pieces: Piece[] = [];
  const counts: Record<string, number> = {};
  const add = (p: Omit<Piece, "id" | "pos" | "dims"> & { pos: Vec3; dims: Piece["dims"] }) => {
    const k = (counts[p.code] = (counts[p.code] ?? 0) + 1);
    pieces.push({
      ...p, id: `${p.code}-${k < 10 ? "0" : ""}${k}`, pos: [r4(p.pos[0]), r4(p.pos[1]), r4(p.pos[2])],
      dims: { w: r4(p.dims.w), h: r4(p.dims.h), t: r4(p.dims.t) }, vol: r4(p.vol), area: r4(p.area ?? 0),
    });
  };

  const cols = Math.max(2, Math.ceil((beamLen - COLUMN_SIDE_M) / COLUMN_SPACING_M) + 1);
  for (const side of [-1, 1]) {
    for (let i = 0; i < cols; i++) {
      const z = -beamLen / 2 + COLUMN_SIDE_M / 2 + (i * (beamLen - COLUMN_SIDE_M)) / (cols - 1);
      add({ code: "CL", kind: "col", step: 1, floor: 0, slot: "frame", pos: [side * beamX, COLUMN_HEIGHT_M / 2, z],
        dims: { w: COLUMN_SIDE_M, h: COLUMN_HEIGHT_M, t: COLUMN_SIDE_M }, vol: COLUMN_SIDE_M ** 2 * COLUMN_HEIGHT_M });
    }
  }
  for (const side of [-1, 1]) {
    add({ code: "BM", kind: "box", step: 2, floor: 0, slot: "frame", pos: [side * beamX, COLUMN_HEIGHT_M + BEAM_DEPTH_M / 2, 0],
      dims: { w: BEAM_WIDTH_M, h: BEAM_DEPTH_M, t: beamLen }, vol: BEAM_WIDTH_M * BEAM_DEPTH_M * beamLen });
  }
  // HC-01 is the slab nearest the opening camera, so the build-up lays the slabs from there across the bay.
  for (let i = 0; i < n; i++) {
    add({ code: "HC", kind: "hollow_core", step: 3, floor: 1, slot: "slab", pos: [0, slabY, floorW / 2 - width / 2 - i * width],
      dims: { w: span, h: thk, t: width - HC_JOINT_M }, cores, vol: span * width * thk * solid, area: span * width });
  }
  if (topping > 0) {
    add({ code: "TP", kind: "box", step: 4, floor: 2, slot: "topping", pos: [0, beamTop + thk + topping / 2, 0],
      dims: { w: span, h: topping, t: floorW }, vol: span * floorW * topping, area: span * floorW });
  }

  // The money shot: from above one corner, looking at the slab ends (where the cores show), with the floor running away to the
  // left. The sun comes from +x +z, so that is the lit end. Only the nearest few metres of a wide floor are framed.
  const shown = Math.min(floorW, 6);
  const view: ModelView = {
    target: [r4(span / 2), r4(beamTop - 0.3), r4(floorW > 6 ? floorW / 2 - 4.5 : 0)],
    dist: r4(clamp(shown + 0.35 * span, 7, 25)),
    yaw: 1.1,
    pitch: 0.26,
  };

  const steps = ["Site", "Columns", "Bearing beams", "Hollow-core slabs", ...(topping > 0 ? ["Topping"] : [])];
  return { pieces, w: r4(2 * (beamX + BEAM_WIDTH_M / 2)), d: r4(beamLen), step_names: steps, warnings, view, slabs };
}
