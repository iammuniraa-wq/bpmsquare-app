// The pure geometry of the pieces: what an opening list means inside a panel, how many cores a slab has, how big a picture to scale is, and the cache that
// keeps the pictures and meshes of a list of 1,000 items bounded. No three.js in here, so it is tested without a graphics card.

import type { Opening } from "@/lib/productionPlan/types";

export type Rect = { x: number; y: number; w: number; h: number };
export type PanelCuts = { doors: Rect[]; windows: Rect[] };

/** A window never touches the panel's edge: the outline of a hole that does cannot be drawn. */
export const EDGE_MM = 10;

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const hit = (a: Rect, b: Rect, gap: number) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;

/**
 * The openings of a panel as the shapes to cut, in millimetres from its bottom left corner. y = 0 (or below) is a door, open at the bottom;
 * anything else is a window. Whatever lies outside the panel is clipped, what overlaps another opening or is nothing is dropped, so the
 * outline built from the result is always a valid shape.
 */
export function panelCuts(width_mm: number, height_mm: number, openings: readonly Opening[] | null | undefined): PanelCuts {
  const doors: Rect[] = [], windows: Rect[] = [];
  if (!openings || !(width_mm > 0) || !(height_mm > 0)) return { doors, windows };
  const W = width_mm, H = height_mm;
  const wins: Rect[] = [];
  const dr: Rect[] = [];
  for (const o of openings) {
    if (!o || !num(o.x) || !num(o.y) || !num(o.w) || !num(o.h) || o.w <= 0 || o.h <= 0) continue;
    if (o.y <= 0) {
      const x0 = Math.max(0, o.x), x1 = Math.min(W, o.x + o.w), top = Math.min(H - EDGE_MM, o.y + o.h);
      if (x1 - x0 >= 1 && top >= 1) dr.push({ x: x0, y: 0, w: x1 - x0, h: top });
    } else {
      const x0 = Math.max(EDGE_MM, o.x), x1 = Math.min(W - EDGE_MM, o.x + o.w), y0 = Math.max(EDGE_MM, o.y), y1 = Math.min(H - EDGE_MM, o.y + o.h);
      if (x1 - x0 >= 1 && y1 - y0 >= 1) wins.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
    }
  }
  dr.sort((a, b) => a.x - b.x);
  let end = 0;
  for (const d of dr) {
    const x0 = Math.max(d.x, end);
    if (d.x + d.w - x0 < 1) continue;
    doors.push({ x: x0, y: 0, w: d.x + d.w - x0, h: d.h });
    end = d.x + d.w;
  }
  for (const w of wins) {
    if (doors.some((d) => hit(w, d, EDGE_MM)) || windows.some((o) => hit(w, o, EDGE_MM))) continue;
    windows.push(w);
  }
  return { doors, windows };
}

/** Hollow-core cores by thickness: the standard sections carry 7, 6 and 5; others by the nearest rule. */
export function coreCount(thickness_mm: number): number {
  if (!(thickness_mm > 0)) return 0;
  if (thickness_mm <= 175) return 7;
  if (thickness_mm <= 232) return 6;
  if (thickness_mm <= 340) return 5;
  if (thickness_mm <= 420) return 4;
  return 3;
}

export const SLAB_WIDTH_M = 1.2;

/** One core's ellipse and where the cores sit across a slab of this thickness, in metres. */
export function coreGeometry(thickness_mm: number) {
  const t = thickness_mm / 1000, n = coreCount(thickness_mm), pitch = 1.09 / Math.max(1, n), ch = Math.max(0.02, t - 0.07);
  const ry = ch / 2, rx = Math.min((pitch - 0.045) / 2, ch * 0.62), cy = 0.038 + ry;
  return { n, pitch, rx: Math.max(0.01, rx), ry, cy, x0: -0.545 + pitch / 2 };
}

/** Strand positions across the slab's width, left to right; none when the count is unknown or zero. Capped so the picture stays legible. */
export function strandXs(strands: number | null | undefined): number[] {
  const n = typeof strands === "number" && Number.isFinite(strands) ? Math.min(24, Math.max(0, Math.round(strands))) : 0;
  return Array.from({ length: n }, (_, i) => -0.6 + (SLAB_WIDTH_M * (i + 0.5)) / n);
}

export type Look3D = { board: "precast" | "hollow_core"; width_mm: number | null; height_mm: number | null; thickness_mm: number | null; openings: readonly Opening[] | null; strands: number | null };

/** What is known enough to draw to scale; null = a plain plate with no numbers. */
export type Known =
  | { kind: "panel"; w: number; h: number; t: number }
  | { kind: "slab"; length: number; width: number; t: number };

/** Metres. A panel needs width and height; a slab its length and thickness. Panel thickness is drawn as 200 mm when nobody has said. */
export function knownShape(l: Look3D): Known | null {
  if (l.board === "hollow_core") {
    if (!l.width_mm || l.width_mm <= 0 || !l.thickness_mm || l.thickness_mm <= 0) return null;
    return { kind: "slab", length: l.width_mm / 1000, width: l.height_mm && l.height_mm > 0 ? l.height_mm / 1000 : SLAB_WIDTH_M, t: l.thickness_mm / 1000 };
  }
  if (!l.width_mm || !l.height_mm || l.width_mm <= 0 || l.height_mm <= 0) return null;
  return { kind: "panel", w: l.width_mm / 1000, h: l.height_mm / 1000, t: (l.thickness_mm && l.thickness_mm > 0 ? l.thickness_mm : 200) / 1000 };
}

/** The longest a slab is drawn: a 12 m slab and a 6 m slab read the same in a small glass, and the caption carries the true length. */
export const SLAB_DRAW_MAX_M = 6;
export const slabDrawLength = (length: number) => Math.min(SLAB_DRAW_MAX_M, Math.max(0.6, length));

export const shapeKey = (l: Look3D): string =>
  `${l.board}|${l.width_mm ?? ""}|${l.height_mm ?? ""}|${l.thickness_mm ?? ""}|${l.strands ?? ""}|${(l.openings ?? []).map((o) => `${o.x},${o.y},${o.w},${o.h}`).join(";")}`;

/** A cheap stable number from a string: it picks which concrete variant a piece gets, so the same piece always looks the same. */
export function hashOf(s: string): number {
  let h = 7;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 997;
  return h;
}

/** The size on screen of a box turned by `yaw` and tipped by `pit` when seen from far away (an orthographic camera), in the box's own units. */
export function boxExtent(sx: number, sy: number, sz: number, yaw: number, pit: number): { w: number; h: number } {
  const cy = Math.cos(yaw), sy2 = Math.sin(yaw), cp = Math.cos(pit), sp = Math.sin(pit);
  let w = 0, h = 0;
  for (const x of [-sx / 2, sx / 2]) for (const y of [-sy / 2, sy / 2]) for (const z of [-sz / 2, sz / 2]) {
    const rx = x * cy + z * sy2, rz = -x * sy2 + z * cy;
    w = Math.max(w, Math.abs(rx));
    h = Math.max(h, Math.abs(y * cp - rz * sp));
  }
  return { w: w * 2, h: h * 2 };
}

export const THUMB_YAW = -0.34, THUMB_PIT = 0.17;
export const SLAB_THUMB_YAW = 0.5, SLAB_THUMB_PIT = 0.3;
const PAD_M = 0.3;

/** The picture of a piece to scale: pixels for the whole image, the metres it covers, and the pixels per metre. `ppm` or `width` decides the scale. */
export function thumbSize(k: Known, scale: { pxPerM: number } | { width: number }): { w: number; h: number; ext: { w: number; h: number }; ppm: number } {
  const ext = k.kind === "panel"
    ? boxExtent(k.w, k.h, k.t, THUMB_YAW, THUMB_PIT)
    : boxExtent(k.width, k.t, slabDrawLength(k.length), SLAB_THUMB_YAW, SLAB_THUMB_PIT);
  const full = { w: ext.w + PAD_M * 2, h: ext.h + PAD_M * 2 };
  const ppm = "pxPerM" in scale ? scale.pxPerM : scale.width / full.w;
  return { w: Math.max(8, Math.round(full.w * ppm)), h: Math.max(8, Math.round(full.h * ppm)), ext: full, ppm };
}

/** Least recently used cache of a fixed size. `onEvict` is where a thrown-away geometry is disposed. */
export class LruCache<V> {
  private m = new Map<string, V>();
  constructor(private max: number, private onEvict?: (v: V, key: string) => void) {}
  get size() { return this.m.size; }
  has(k: string) { return this.m.has(k); }
  get(k: string): V | undefined {
    const v = this.m.get(k);
    if (v === undefined) return undefined;
    this.m.delete(k);
    this.m.set(k, v);
    return v;
  }
  set(k: string, v: V): V {
    if (this.m.has(k)) this.m.delete(k);
    this.m.set(k, v);
    while (this.m.size > this.max) {
      const first = this.m.keys().next().value as string;
      const old = this.m.get(first) as V;
      this.m.delete(first);
      this.onEvict?.(old, first);
    }
    return v;
  }
  clear() {
    for (const [k, v] of this.m) this.onEvict?.(v, k);
    this.m.clear();
  }
}
