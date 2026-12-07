// Plane geometry of polylines, with bulges (arc segments). Pure, in drawing units; the reader converts to metres.

export type Vertex = { x: number; y: number; bulge: number };

/** A segment between two vertices, taking the first vertex's bulge into account: its length and the signed area between the arc and the chord. */
function segment(a: Vertex, b: Vertex): { length: number; cap: number } {
  const c = Math.hypot(b.x - a.x, b.y - a.y);
  if (!a.bulge || c === 0) return { length: c, cap: 0 };
  const theta = 4 * Math.atan(Math.abs(a.bulge));
  const r = c / (2 * Math.sin(theta / 2));
  return { length: r * theta, cap: Math.sign(a.bulge) * (r * r / 2) * (theta - Math.sin(theta)) };
}

export type PolyMetrics = { length: number; area: number; bbox: [number, number, number, number] | null };

/** Length (or perimeter when closed), area (closed only; always positive) and bounding box of a 2D polyline. Arc bulges are exact in length and area. */
export function polyMetrics(v: readonly Vertex[], closed: boolean): PolyMetrics {
  if (v.length === 0) return { length: 0, area: 0, bbox: null };
  let length = 0, shoelace = 0, caps = 0;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const last = closed ? v.length : v.length - 1;
  for (let i = 0; i < v.length; i++) {
    const p = v[i];
    if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
    if (i >= last) continue;
    const q = v[(i + 1) % v.length];
    const s = segment(p, q);
    length += s.length;
    shoelace += p.x * q.y - q.x * p.y;
    caps += s.cap;
  }
  const area = closed && (v.length >= 3 || (v.length === 2 && caps !== 0)) ? Math.abs(shoelace / 2 + caps) : 0;
  return { length, area, bbox: [minX, minY, maxX, maxY] };
}

export function length3d(pts: readonly { x: number; y: number; z: number }[], closed: boolean): number {
  let l = 0;
  for (let i = 0; i + 1 < pts.length; i++) l += Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y, pts[i + 1].z - pts[i].z);
  if (closed && pts.length > 2) l += Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y, pts[0].z - pts[pts.length - 1].z);
  return l;
}

/** An arc's length from its radius and its start and end angles in degrees (counter-clockwise from start to end). */
export function arcLength(radius: number, startDeg: number, endDeg: number): number {
  let sweep = (endDeg - startDeg) % 360;
  if (sweep <= 0) sweep += 360;
  return radius * sweep * Math.PI / 180;
}
