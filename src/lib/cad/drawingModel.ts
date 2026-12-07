// The drawable model of a CAD file (docs/design/pcbs-cad-extraction.md section 4, "Viewer"): a compact list of primitives per layout, stored as
// ONE JSON file per extraction (never as rows) and drawn by the screen as plain SVG. Pure: the builder writes it, the viewer and the tests read it.
//
// A geometry primitive is a flat number array so that 200 000 of them stay small in JSON and in memory:
//   [kind, layer, handle, ...numbers]     layer = index into model.layers; handle = index into model.handles, or -1
//   LINE   x1 y1 x2 y2
//   POLY   closed(0|1) then x y bulge for every vertex (a bulge is the tangent of a quarter of the arc's sweep, as in DXF)
//   CIRCLE cx cy r
//   ARC    cx cy r startDeg endDeg (counter-clockwise from start to end)
// The handle of a primitive that came out of a block is the handle of the INSERT that placed it (the pickable owner), so one click on a tag
// selects the whole tag.

export const LINE = 1, POLY = 2, CIRCLE = 3, ARC = 4;
export type GeoPrim = number[];
/** [layer, handle, x, y, height, rotationDeg, text, anchor] where anchor is 0 left, 1 centre, 2 right. A height of 0 means "not stated". */
export type TextPrim = [number, number, number, number, number, number, string, number];
export type Box = [number, number, number, number];

export type DrawingLayer = { name: string; aci: number | null; rgb: string | null; off: boolean; frozen: boolean; locked: boolean; count: number };
export type DrawingLayout = {
  name: string;
  kind: "model" | "paper";
  extents: Box | null;
  paper: [number, number] | null;
  geo: GeoPrim[];
  text: TextPrim[];
  /** Primitives of this layout that were not kept because the drawing limit was reached. */
  dropped: number;
};
export type DrawingModel = {
  v: 1;
  readerVersion: string;
  units: string;
  fileHash: string | null;
  layers: DrawingLayer[];
  handles: string[];
  layouts: DrawingLayout[];
  /** True when the primitive limit was reached: some of the drawing is not drawn. */
  simplified: boolean;
  primitives: number;
  limit: number;
};

const r4 = (x: number) => String(Number(x.toFixed(4)));
export const num4 = r4;

// ── Boxes ────────────────────────────────────────────────────────────────────────────────────────────────────────

export function emptyBox(): Box { return [Infinity, Infinity, -Infinity, -Infinity]; }
export function growBox(b: Box, x: number, y: number): void {
  if (x < b[0]) b[0] = x; if (y < b[1]) b[1] = y; if (x > b[2]) b[2] = x; if (y > b[3]) b[3] = y;
}
export function mergeBox(a: Box, b: Box): void { growBox(a, b[0], b[1]); growBox(a, b[2], b[3]); }
export const boxValid = (b: Box): boolean => Number.isFinite(b[0]) && Number.isFinite(b[1]) && b[2] >= b[0] && b[3] >= b[1];

export function growGeo(b: Box, p: GeoPrim): void {
  switch (p[0]) {
    case LINE: growBox(b, p[3], p[4]); growBox(b, p[5], p[6]); break;
    case POLY: {
      const n = Math.floor((p.length - 4) / 3);
      for (let k = 0; k < n; k++) {
        const x0 = p[4 + k * 3], y0 = p[5 + k * 3];
        growBox(b, x0, y0);
        const bulge = p[6 + k * 3];
        if (!bulge || (k + 1 >= n && p[3] !== 1)) continue;
        const j = (k + 1) % n, x1 = p[4 + j * 3], y1 = p[5 + j * 3];
        const c = Math.hypot(x1 - x0, y1 - y0);
        if (c === 0) continue;
        const theta = 4 * Math.atan(Math.abs(bulge)), r = c / (2 * Math.sin(theta / 2));
        // The apex of a bulge of at most a semicircle bounds it; a bigger one is bounded by its whole circle.
        const mx = (x0 + x1) / 2, my = (y0 + y1) / 2, nx = (y1 - y0) / c, ny = -(x1 - x0) / c, side = bulge > 0 ? 1 : -1;
        if (Math.abs(bulge) <= 1) { const s = (Math.abs(bulge) * c) / 2; growBox(b, mx + nx * s * side, my + ny * s * side); } else {
          const h = r * Math.cos(theta / 2) * side, cx = mx - nx * h, cy = my - ny * h;
          growBox(b, cx - r, cy - r); growBox(b, cx + r, cy + r);
        }
      }
      break;
    }
    case CIRCLE: case ARC: growBox(b, p[3] - p[5], p[4] - p[5]); growBox(b, p[3] + p[5], p[4] + p[5]); break;
  }
}
export function growText(b: Box, t: TextPrim): void { growBox(b, t[2], t[3]); }

// ── SVG path data ────────────────────────────────────────────────────────────────────────────────────────────────

function bulgeArc(x0: number, y0: number, x1: number, y1: number, bulge: number): string {
  const c = Math.hypot(x1 - x0, y1 - y0);
  if (c === 0) return "";
  const theta = 4 * Math.atan(Math.abs(bulge));
  const r = c / (2 * Math.sin(theta / 2));
  return `A${r4(r)} ${r4(r)} 0 ${theta > Math.PI ? 1 : 0} ${bulge > 0 ? 1 : 0} ${r4(x1)} ${r4(y1)}`;
}

/** SVG path data of one primitive, in drawing coordinates (the screen draws it inside a group that flips y). */
export function geoPath(p: GeoPrim): string {
  switch (p[0]) {
    case LINE: return `M${r4(p[3])} ${r4(p[4])}L${r4(p[5])} ${r4(p[6])}`;
    case POLY: return finishPoly(p, Math.floor((p.length - 4) / 3), p[3] === 1);
    case CIRCLE: { const cx = p[3], cy = p[4], r = p[5]; return `M${r4(cx + r)} ${r4(cy)}A${r4(r)} ${r4(r)} 0 1 0 ${r4(cx - r)} ${r4(cy)}A${r4(r)} ${r4(r)} 0 1 0 ${r4(cx + r)} ${r4(cy)}`; }
    case ARC: {
      const cx = p[3], cy = p[4], r = p[5];
      let sweep = (p[7] - p[6]) % 360;
      if (sweep <= 0) sweep += 360;
      if (sweep >= 359.99) return geoPath([CIRCLE, p[1], p[2], cx, cy, r]);
      const a0 = (p[6] * Math.PI) / 180, a1 = (p[7] * Math.PI) / 180;
      return `M${r4(cx + r * Math.cos(a0))} ${r4(cy + r * Math.sin(a0))}A${r4(r)} ${r4(r)} 0 ${sweep > 180 ? 1 : 0} 1 ${r4(cx + r * Math.cos(a1))} ${r4(cy + r * Math.sin(a1))}`;
    }
    default: return "";
  }
}

function finishPoly(p: GeoPrim, n: number, closed: boolean): string {
  if (n === 0) return "";
  let d = `M${r4(p[4])} ${r4(p[5])}`;
  const last = closed ? n : n - 1;
  for (let k = 0; k < last; k++) {
    const j = (k + 1) % n;
    const x1 = p[4 + j * 3], y1 = p[5 + j * 3];
    const bulge = p[6 + k * 3];
    if (closed && k === n - 1 && !bulge) continue;
    d += bulge ? bulgeArc(p[4 + k * 3], p[5 + k * 3], x1, y1, bulge) || `L${r4(x1)} ${r4(y1)}` : `L${r4(x1)} ${r4(y1)}`;
  }
  return closed ? d + "Z" : d;
}

/** One path string per layer for the layout (a handful of elements however many primitives there are). Layers that are in `skip` are left out. */
export function layerPaths(layout: DrawingLayout): Map<number, string> {
  const parts = new Map<number, string[]>();
  for (const p of layout.geo) {
    const d = geoPath(p);
    if (!d) continue;
    let a = parts.get(p[1]);
    if (!a) { a = []; parts.set(p[1], a); }
    a.push(d);
  }
  const out = new Map<number, string>();
  for (const [k, a] of parts) out.set(k, a.join(""));
  return out;
}

/** The path of every primitive and the box of every text that belongs to a handle (what a click or a row selects). */
export function handleShapes(layout: DrawingLayout, handle: number): { path: string; texts: TextPrim[] } {
  let path = "";
  for (const p of layout.geo) if (p[2] === handle) path += geoPath(p);
  return { path, texts: layout.text.filter((t) => t[1] === handle) };
}

/** How big a text is drawn: its height (the fallback when the file states none), its longest line in drawing units and how many lines it has. */
export function textMetrics(t: TextPrim, fallbackHeight: number): { h: number; w: number; lines: number } {
  const h = t[4] > 0 ? t[4] : fallbackHeight;
  const rows = t[6].split("\n");
  return { h, w: Math.max(...rows.map((r) => r.length)) * h * 0.6, lines: rows.length };
}

/** The four corners of a text's box, turned by its rotation and shifted by its anchor. */
export function textCorners(t: TextPrim, fallbackHeight: number): [number, number][] {
  const m = textMetrics(t, fallbackHeight);
  const x0 = t[7] === 1 ? -m.w / 2 : t[7] === 2 ? -m.w : 0;
  const y0 = -(m.lines - 1) * 1.4 * m.h - 0.25 * m.h, y1 = m.h;
  const c = Math.cos((t[5] * Math.PI) / 180), s = Math.sin((t[5] * Math.PI) / 180);
  return ([[x0, y0], [x0 + m.w, y0], [x0 + m.w, y1], [x0, y1]] as [number, number][]).map(([x, y]) => [t[2] + x * c - y * s, t[3] + x * s + y * c]);
}

/** The bounding box of every primitive and text that belongs to each handle, for one layout. */
export function handleBoxes(layout: DrawingLayout, fallbackHeight: number): Map<number, Box> {
  const out = new Map<number, Box>();
  const get = (h: number) => { let b = out.get(h); if (!b) { b = emptyBox(); out.set(h, b); } return b; };
  for (const p of layout.geo) if (p[2] >= 0) growGeo(get(p[2]), p);
  for (const t of layout.text) if (t[1] >= 0) { const b = get(t[1]); for (const [x, y] of textCorners(t, fallbackHeight)) growBox(b, x, y); }
  return out;
}

// ── Picking ─────────────────────────────────────────────────────────────────────────────────────────────────────

function segDist(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1, dy = y2 - y1;
  const l2 = dx * dx + dy * dy;
  let t = l2 === 0 ? 0 : ((px - x1) * dx + (py - y1) * dy) / l2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function arcDist(px: number, py: number, cx: number, cy: number, r: number, a0: number, a1: number): number {
  let sweep = (a1 - a0) % 360;
  if (sweep <= 0) sweep += 360;
  const ang = ((Math.atan2(py - cy, px - cx) * 180) / Math.PI - a0 + 720) % 360;
  if (ang <= sweep) return Math.abs(Math.hypot(px - cx, py - cy) - r);
  const e0 = (a0 * Math.PI) / 180, e1 = (a1 * Math.PI) / 180;
  return Math.min(Math.hypot(px - (cx + r * Math.cos(e0)), py - (cy + r * Math.sin(e0))), Math.hypot(px - (cx + r * Math.cos(e1)), py - (cy + r * Math.sin(e1))));
}

/** Distance from a point to a primitive's outline. */
export function geoDistance(p: GeoPrim, x: number, y: number): number {
  switch (p[0]) {
    case LINE: return segDist(x, y, p[3], p[4], p[5], p[6]);
    case CIRCLE: return Math.abs(Math.hypot(x - p[3], y - p[4]) - p[5]);
    case ARC: return arcDist(x, y, p[3], p[4], p[5], p[6], p[7]);
    case POLY: {
      const n = Math.floor((p.length - 4) / 3);
      const last = p[3] === 1 ? n : n - 1;
      let best = Infinity;
      for (let k = 0; k < last; k++) {
        const j = (k + 1) % n;
        const x0 = p[4 + k * 3], y0 = p[5 + k * 3], x1 = p[4 + j * 3], y1 = p[5 + j * 3], b = p[6 + k * 3];
        let d: number;
        if (b) {
          const c = Math.hypot(x1 - x0, y1 - y0);
          if (c === 0) { d = Math.hypot(x - x0, y - y0); } else {
            const theta = 4 * Math.atan(Math.abs(b)), r = c / (2 * Math.sin(theta / 2));
            // The centre sits on the chord's perpendicular bisector, to the left of the travel direction for a positive bulge (a negative height when the arc is over half a circle).
            const mx = (x0 + x1) / 2, my = (y0 + y1) / 2, nx = -(y1 - y0) / c, ny = (x1 - x0) / c;
            const h = r * Math.cos(theta / 2) * (b > 0 ? 1 : -1);
            const cx = mx + nx * h, cy = my + ny * h;
            const a0 = (Math.atan2(y0 - cy, x0 - cx) * 180) / Math.PI, a1 = (Math.atan2(y1 - cy, x1 - cx) * 180) / Math.PI;
            d = b > 0 ? arcDist(x, y, cx, cy, r, a0, a1) : arcDist(x, y, cx, cy, r, a1, a0);
          }
        } else d = segDist(x, y, x0, y0, x1, y1);
        if (d < best) best = d;
      }
      if (n === 1) best = Math.hypot(x - p[4], y - p[5]);
      return best;
    }
    default: return Infinity;
  }
}

/** Distance from a point to a text's box (0 inside it). The box follows the text's rotation, anchor and number of lines. */
export function textDistance(t: TextPrim, x: number, y: number, fallbackHeight: number): number {
  const m = textMetrics(t, fallbackHeight);
  const rot = (t[5] * Math.PI) / 180;
  const dx = x - t[2], dy = y - t[3];
  const lx = dx * Math.cos(rot) + dy * Math.sin(rot), ly = -dx * Math.sin(rot) + dy * Math.cos(rot);
  const x0 = t[7] === 1 ? -m.w / 2 : t[7] === 2 ? -m.w : 0;
  const y0 = -(m.lines - 1) * 1.4 * m.h - 0.25 * m.h;
  return Math.hypot(Math.max(x0 - lx, 0, lx - (x0 + m.w)), Math.max(y0 - ly, 0, ly - m.h));
}

export type Pick = { handle: number; distance: number };

/** The nearest pickable primitive within `tol` of (x, y), among the layers `visible` says are shown. */
export function pickAt(layout: DrawingLayout, x: number, y: number, tol: number, visible: (layer: number) => boolean, fallbackHeight: number): Pick | null {
  let best: Pick | null = null;
  for (const p of layout.geo) {
    if (p[2] < 0 || !visible(p[1])) continue;
    const d = geoDistance(p, x, y);
    if (d <= tol && (!best || d < best.distance)) best = { handle: p[2], distance: d };
  }
  for (const t of layout.text) {
    if (t[1] < 0 || !visible(t[0])) continue;
    const d = textDistance(t, x, y, fallbackHeight);
    if (d <= tol && (!best || d < best.distance)) best = { handle: t[1], distance: d };
  }
  return best;
}
