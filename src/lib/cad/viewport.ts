import type { Box } from "./drawingModel";

// The camera of the Drawing view, as plain numbers: the drawing point (cx, cy) sits at the centre of the screen and `s` is pixels per drawing
// unit. y points up in the drawing and down on the screen, so the screen draws the model inside a group that flips y. Pure, so the maths is tested.

export type View = { cx: number; cy: number; s: number };
export type Size = { w: number; h: number };

export const toWorld = (v: View, z: Size, px: number, py: number): [number, number] => [v.cx + (px - z.w / 2) / v.s, v.cy - (py - z.h / 2) / v.s];
export const toScreen = (v: View, z: Size, x: number, y: number): [number, number] => [z.w / 2 + (x - v.cx) * v.s, z.h / 2 - (y - v.cy) * v.s];

/** The SVG transform that places drawing coordinates on the screen (y flipped). */
export const groupTransform = (v: View, z: Size): string => `translate(${(z.w / 2 - v.cx * v.s).toFixed(3)} ${(z.h / 2 + v.cy * v.s).toFixed(3)}) scale(${v.s} ${-v.s})`;

/** The view that shows `box` whole, with `pad` (a fraction) around it. A box with no size is shown at a fixed scale. */
export function fitView(box: Box | null, z: Size, pad = 0.06): View {
  if (!box || z.w <= 0 || z.h <= 0) return { cx: 0, cy: 0, s: 1 };
  const w = box[2] - box[0], h = box[3] - box[1];
  const cx = (box[0] + box[2]) / 2, cy = (box[1] + box[3]) / 2;
  if (!(w > 0) && !(h > 0)) return { cx, cy, s: 1 };
  const s = Math.min(w > 0 ? z.w / (w * (1 + pad * 2)) : Infinity, h > 0 ? z.h / (h * (1 + pad * 2)) : Infinity);
  return { cx, cy, s };
}

/** Zooms by `factor` keeping the drawing point under (px, py) where it is; the scale stays within [min, max]. */
export function zoomAt(v: View, z: Size, factor: number, px: number, py: number, min: number, max: number): View {
  const s = Math.min(max, Math.max(min, v.s * factor));
  if (s === v.s) return v;
  const [x, y] = toWorld(v, z, px, py);
  return { cx: x - (px - z.w / 2) / s, cy: y + (py - z.h / 2) / s, s };
}

export function panBy(v: View, dxPx: number, dyPx: number): View {
  return { cx: v.cx - dxPx / v.s, cy: v.cy + dyPx / v.s, s: v.s };
}

/** The scale range around a fit scale: far enough out to see the whole sheet small, far enough in to read a hairline detail. */
export const scaleRange = (fit: number): [number, number] => [fit / 8, fit * 4000];

/** The drawing rectangle the screen shows. */
export function visibleBox(v: View, z: Size): Box {
  const [x0, y1] = toWorld(v, z, 0, 0), [x1, y0] = toWorld(v, z, z.w, z.h);
  return [x0, y0, x1, y1];
}

export const boxesTouch = (a: Box, b: Box): boolean => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];

/** Linear blend of two views, for the zoom-to animation. */
export const lerpView = (a: View, b: View, t: number): View => ({ cx: a.cx + (b.cx - a.cx) * t, cy: a.cy + (b.cy - a.cy) * t, s: a.s * Math.pow(b.s / a.s, t) });
