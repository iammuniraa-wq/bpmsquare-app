import { ARC, CIRCLE, LINE, POLY, growBox, growGeo, emptyBox, boxValid, type Box, type DrawingLayer, type DrawingLayout, type DrawingModel, type GeoPrim, type TextPrim } from "../drawingModel";
import { MAX_ARRAY_COPIES, MAX_DRAW_PRIMS, MAX_INSERT_DEPTH } from "../limits";
import { mtextToPlain, textToPlain } from "./mtext";
import type { Rec } from "./tokenizer";

// The drawable geometry of a DXF (design section 4, slice 2). It is collected while the reader walks the file, kept per CONTAINER (model
// space, a paper layout, or a block definition) in the container's own coordinates, and expanded at the end: every INSERT places its block with
// position, scale, rotation and array spacing, nested inserts follow to a depth limit, and the whole drawing stops at a primitive limit
// ("simplified"). Pure TypeScript, no packages. Entity colours are not read: a primitive is drawn in its layer's colour.

export type LayerInfo = { name: string; color: number | null; rgb?: string | null; off: boolean; frozen: boolean; locked: boolean };
type Cx = { layout: string; def: string | null };
type Pt = [number, number];

type RawInsert = {
  block: string; x: number; y: number; sx: number; sy: number; rot: number; cols: number; rows: number; dx: number; dy: number;
  layer: number; handle: number; attribs: TextPrim[]; /** A dimension or table block: placed where it is stored, no base point. */ proxy: boolean;
  fallback?: { geo: GeoPrim[]; text: TextPrim[] };
};
type Container = { geo: GeoPrim[]; text: TextPrim[]; inserts: RawInsert[]; base: Pt };
type Matrix = [number, number, number, number, number, number];

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
const DEG = Math.PI / 180;

const compose = (m: Matrix, t: Matrix): Matrix => [
  m[0] * t[0] + m[2] * t[1], m[1] * t[0] + m[3] * t[1],
  m[0] * t[2] + m[2] * t[3], m[1] * t[2] + m[3] * t[3],
  m[0] * t[4] + m[2] * t[5] + m[4], m[1] * t[4] + m[3] * t[5] + m[5],
];
const apply = (m: Matrix, x: number, y: number): Pt => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

/** Whether a matrix keeps circles round (equal scale on both axes, no skew) and whether it mirrors. */
export function matrixKind(m: Matrix): { similar: boolean; mirrored: boolean; scale: number; rotDeg: number } {
  const sx = Math.hypot(m[0], m[1]), sy = Math.hypot(m[2], m[3]);
  const eps = 1e-9 * Math.max(sx, sy, 1e-12);
  return { similar: Math.abs(sx - sy) <= eps && Math.abs(m[0] * m[2] + m[1] * m[3]) <= eps * Math.max(sx, sy), mirrored: m[0] * m[3] - m[1] * m[2] < 0, scale: sx, rotDeg: Math.atan2(m[1], m[0]) / DEG };
}

export function arcPoints(cx: number, cy: number, r: number, a0: number, a1: number, stepDeg = 6): Pt[] {
  let sweep = (a1 - a0) % 360;
  if (sweep <= 0) sweep += 360;
  const n = Math.max(2, Math.ceil(sweep / stepDeg));
  const out: Pt[] = [];
  for (let i = 0; i <= n; i++) { const a = (a0 + (sweep * i) / n) * DEG; out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
  return out;
}

/** The points of a polyline with its bulges turned into short chords. */
export function flattenBulges(v: { x: number; y: number; b: number }[], closed: boolean): Pt[] {
  const out: Pt[] = [];
  const last = closed ? v.length : v.length - 1;
  for (let k = 0; k < v.length; k++) {
    out.push([v[k].x, v[k].y]);
    if (k >= last || !v[k].b) continue;
    const q = v[(k + 1) % v.length];
    const c = Math.hypot(q.x - v[k].x, q.y - v[k].y);
    if (c === 0) continue;
    const theta = 4 * Math.atan(Math.abs(v[k].b)), r = c / (2 * Math.sin(theta / 2));
    const nx = -(q.y - v[k].y) / c, ny = (q.x - v[k].x) / c, h = r * Math.cos(theta / 2) * (v[k].b > 0 ? 1 : -1);
    const cx = (v[k].x + q.x) / 2 + nx * h, cy = (v[k].y + q.y) / 2 + ny * h;
    const a0 = Math.atan2(v[k].y - cy, v[k].x - cx), n = Math.max(2, Math.ceil((theta / DEG) / 6));
    const dir = v[k].b > 0 ? 1 : -1;
    for (let i = 1; i < n; i++) { const a = a0 + (dir * theta * i) / n; out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
  }
  return out;
}

const poly = (layer: number, handle: number, pts: Pt[], closed: boolean): GeoPrim => {
  const p: GeoPrim = [POLY, layer, handle, closed ? 1 : 0];
  for (const [x, y] of pts) p.push(x, y, 0);
  return p;
};

const DRAWABLE = new Set(["LINE", "LWPOLYLINE", "POLYLINE", "CIRCLE", "ARC", "ELLIPSE", "SOLID", "TRACE", "LEADER", "HATCH", "TEXT", "MTEXT", "VIEWPORT", "INSERT", "DIMENSION", "ACAD_TABLE"]);
const clean = (s: string): string => s.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").slice(0, 500);

export class DrawingBuilder {
  private containers = new Map<string, Container>();
  private layerNames: string[] = [];
  private layerMap = new Map<string, number>();
  private handleList: string[] = [];
  private handleMap = new Map<string, number>();

  private container(key: string): Container {
    let c = this.containers.get(key);
    if (!c) { c = { geo: [], text: [], inserts: [], base: [0, 0] }; this.containers.set(key, c); }
    return c;
  }
  private layer(name: string): number {
    let i = this.layerMap.get(name);
    if (i === undefined) { i = this.layerNames.length; this.layerNames.push(name); this.layerMap.set(name, i); }
    return i;
  }
  private handle(h: string | undefined): number {
    if (!h) return -1;
    let i = this.handleMap.get(h);
    if (i === undefined) { i = this.handleList.length; this.handleList.push(h); this.handleMap.set(h, i); }
    return i;
  }

  defineBlock(name: string, base: Pt): void { this.container(`B:${name}`).base = base; }

  private text(rec: Rec, raw: string, mtext: boolean, layer: number, handle: number): TextPrim | null {
    const plain = clean(mtext ? mtextToPlain(raw) : textToPlain(raw));
    if (plain === "") return null;
    let x = rec.num(10), y = rec.num(20);
    if (x === undefined || y === undefined) return null;
    const h = rec.num(40) ?? 0;
    let rot = rec.num(50) ?? 0;
    let anchor = 0;
    if (mtext) {
      const dx = rec.num(11), dy = rec.num(21);
      if (rec.num(50) === undefined && dx !== undefined && dy !== undefined && (dx !== 0 || dy !== 0)) rot = Math.atan2(dy, dx) / DEG;
      const att = rec.num(71) ?? 1;
      const col = (att - 1) % 3, row = Math.floor((att - 1) / 3);
      anchor = col === 1 ? 1 : col === 2 ? 2 : 0;
      const lines = plain.split("\n").length;
      const shift = row === 0 ? h : row === 1 ? h - 0.7 * lines * h : h - 1.4 * lines * h;
      const r = rot * DEG;
      x += shift * Math.sin(r); y -= shift * Math.cos(r);
    } else {
      const a72 = rec.num(72) ?? 0, ax = rec.num(11), ay = rec.num(21);
      if ((a72 === 1 || a72 === 2 || a72 === 4) && ax !== undefined && ay !== undefined) { x = ax; y = ay; anchor = a72 === 2 ? 2 : 1; }
      else if ((rec.num(73) ?? 0) !== 0 && ax !== undefined && ay !== undefined && a72 === 0) { x = ax; y = ay; }
    }
    return [layer, handle, x, y, h, rot, plain, anchor];
  }

  /** Reads one entity (and the sub-records it owns) into the container it sits in. */
  add(rec: Rec, subs: Rec[], cx: Cx): void {
    const type = rec.type;
    if (!DRAWABLE.has(type)) return;
    const c = this.container(cx.def ? `B:${cx.def}` : `L:${cx.layout}`);
    const layer = this.layer(rec.layer);
    const handle = cx.def ? -1 : this.handle(rec.handle);
    switch (type) {
      case "LINE": {
        const a = [rec.num(10), rec.num(20), rec.num(11), rec.num(21)];
        if (a.some((v) => v === undefined)) return;
        c.geo.push([LINE, layer, handle, a[0]!, a[1]!, a[2]!, a[3]!]);
        return;
      }
      case "LWPOLYLINE": {
        const p: GeoPrim = [POLY, layer, handle, ((rec.num(70) ?? 0) & 1) === 1 ? 1 : 0];
        let n = 0;
        for (let i = 1; i < rec.length; i++) {
          const code = rec.code(i);
          if (code === 10) { p.push(Number(rec.val(i)), 0, 0); n++; }
          else if (code === 20 && n) p[p.length - 2] = Number(rec.val(i));
          else if (code === 42 && n) p[p.length - 1] = Number(rec.val(i)) || 0;
        }
        if (n >= 2 && p.slice(4).every(Number.isFinite)) c.geo.push(p);
        return;
      }
      case "POLYLINE": {
        const flags = rec.num(70) ?? 0;
        if (flags & (16 | 64)) return;
        const p: GeoPrim = [POLY, layer, handle, flags & 1 ? 1 : 0];
        let n = 0;
        for (const s of subs) {
          if (((s.num(70) ?? 0) & 16) !== 0) continue;
          const x = s.num(10), y = s.num(20);
          if (x !== undefined && y !== undefined) { p.push(x, y, s.num(42) ?? 0); n++; }
        }
        if (n >= 2) c.geo.push(p);
        return;
      }
      case "CIRCLE": {
        const x = rec.num(10), y = rec.num(20), r = rec.num(40);
        if (x !== undefined && y !== undefined && r !== undefined && r > 0) c.geo.push([CIRCLE, layer, handle, x, y, r]);
        return;
      }
      case "ARC": {
        const x = rec.num(10), y = rec.num(20), r = rec.num(40), a = rec.num(50), b = rec.num(51);
        if (x !== undefined && y !== undefined && r !== undefined && r > 0 && a !== undefined && b !== undefined) c.geo.push([ARC, layer, handle, x, y, r, a, b]);
        return;
      }
      case "ELLIPSE": {
        const x = rec.num(10), y = rec.num(20), mx = rec.num(11), my = rec.num(21), ratio = rec.num(40);
        if (x === undefined || y === undefined || mx === undefined || my === undefined || !ratio) return;
        const t0 = rec.num(41) ?? 0, t1 = rec.num(42) ?? 2 * Math.PI;
        let sweep = t1 - t0;
        if (sweep <= 0) sweep += 2 * Math.PI;
        const n = Math.max(8, Math.ceil(sweep / (Math.PI / 24)));
        const pts: Pt[] = [];
        for (let i = 0; i <= n; i++) { const t = t0 + (sweep * i) / n; pts.push([x + mx * Math.cos(t) - ratio * my * Math.sin(t), y + my * Math.cos(t) + ratio * mx * Math.sin(t)]); }
        const full = sweep >= 2 * Math.PI - 1e-6;
        c.geo.push(poly(layer, handle, full ? pts.slice(0, -1) : pts, full));
        return;
      }
      case "SOLID": case "TRACE": {
        const q: (Pt | null)[] = [[10, 20], [11, 21], [13, 23], [12, 22]].map(([a, b]) => { const x = rec.num(a), y = rec.num(b); return x === undefined || y === undefined ? null : [x, y]; });
        const pts = q.filter((p): p is Pt => !!p);
        if (pts.length >= 3) c.geo.push(poly(layer, handle, pts, true));
        return;
      }
      case "LEADER": {
        const pts: Pt[] = [];
        let x: number | undefined;
        for (let i = 1; i < rec.length; i++) {
          const code = rec.code(i);
          if (code === 10) x = Number(rec.val(i));
          else if (code === 20 && x !== undefined) { const y = Number(rec.val(i)); if (Number.isFinite(x) && Number.isFinite(y)) pts.push([x, y]); x = undefined; }
        }
        if (pts.length >= 2) c.geo.push(poly(layer, handle, pts, false));
        return;
      }
      case "HATCH": this.hatch(rec, c, layer, handle); return;
      case "TEXT": { const t = this.text(rec, rec.get(1) ?? "", false, layer, handle); if (t) c.text.push(t); return; }
      case "MTEXT": { const t = this.text(rec, rec.all(3).join("") + (rec.get(1) ?? ""), true, layer, handle); if (t) c.text.push(t); return; }
      case "VIEWPORT": {
        if (cx.def) return;
        const id = rec.num(69), x = rec.num(10), y = rec.num(20), w = rec.num(40), h = rec.num(41);
        if (id === undefined || id === 1 || x === undefined || y === undefined || !w || !h) return;
        c.geo.push(poly(layer, handle, [[x - w / 2, y - h / 2], [x + w / 2, y - h / 2], [x + w / 2, y + h / 2], [x - w / 2, y + h / 2]], true));
        return;
      }
      case "INSERT": case "DIMENSION": case "ACAD_TABLE": {
        const name = (rec.get(2) ?? "").trim();
        if (!name) return;
        const isInsert = type === "INSERT";
        const ins: RawInsert = {
          block: name, x: isInsert || type === "ACAD_TABLE" ? rec.num(10) ?? 0 : 0, y: isInsert || type === "ACAD_TABLE" ? rec.num(20) ?? 0 : 0,
          sx: isInsert ? rec.num(41) ?? 1 : 1, sy: isInsert ? rec.num(42) ?? 1 : 1, rot: isInsert ? rec.num(50) ?? 0 : 0,
          cols: isInsert ? Math.max(1, Math.floor(rec.num(70) ?? 1)) : 1, rows: isInsert ? Math.max(1, Math.floor(rec.num(71) ?? 1)) : 1,
          dx: rec.num(44) ?? 0, dy: rec.num(45) ?? 0, layer, handle, attribs: [], proxy: type === "DIMENSION",
        };
        if (isInsert) {
          for (const a of subs) {
            if (((a.num(70) ?? 0) & 1) !== 0) continue; // a hidden attribute is not drawn
            const t = this.text(a, a.get(1) ?? "", false, this.layer(a.layer), handle);
            if (t) ins.attribs.push(t);
          }
        }
        if (type === "DIMENSION") ins.fallback = this.dimensionFallback(rec, layer, handle);
        c.inserts.push(ins);
        return;
      }
      default: return;
    }
  }

  private dimensionFallback(rec: Rec, layer: number, handle: number): { geo: GeoPrim[]; text: TextPrim[] } | undefined {
    const x1 = rec.num(13), y1 = rec.num(23), x2 = rec.num(14), y2 = rec.num(24);
    const geo: GeoPrim[] = [], text: TextPrim[] = [];
    if (x1 !== undefined && y1 !== undefined && x2 !== undefined && y2 !== undefined) geo.push([LINE, layer, handle, x1, y1, x2, y2]);
    const override = rec.get(1)?.trim();
    const measured = rec.num(42);
    const shown = override && override !== "<>" ? textToPlain(override).replace("<>", measured !== undefined ? String(Number(measured.toFixed(2))) : "") : measured !== undefined ? String(Number(measured.toFixed(2))) : "";
    const mx = rec.num(11) ?? (x1 !== undefined && x2 !== undefined ? (x1 + x2) / 2 : undefined), my = rec.num(21) ?? (y1 !== undefined && y2 !== undefined ? (y1 + y2) / 2 : undefined);
    if (shown && mx !== undefined && my !== undefined) text.push([layer, handle, mx, my, 0, 0, clean(shown), 1]);
    return geo.length || text.length ? { geo, text } : undefined;
  }

  private hatch(rec: Rec, c: Container, layer: number, handle: number): void {
    const n = rec.length;
    let i = 1;
    const code = (k: number) => rec.code(k), val = (k: number) => Number(rec.val(k));
    while (i < n && code(i) !== 91) i++;
    if (i >= n) return;
    const paths = val(i); i++;
    for (let pth = 0; pth < paths && pth < 200 && i < n; pth++) {
      while (i < n && code(i) !== 92) i++;
      if (i >= n) return;
      const flags = val(i); i++;
      if (flags & 2) {
        let bulge = false, count = 0;
        while (i < n && code(i) !== 93) { if (code(i) === 72) bulge = val(i) !== 0; i++; }
        if (i >= n) return;
        count = val(i); i++;
        const verts: { x: number; y: number; b: number }[] = [];
        while (i < n && verts.length < count && code(i) !== 97) {
          if (code(i) === 10) { const v = { x: val(i), y: 0, b: 0 }; i++; if (i < n && code(i) === 20) { v.y = val(i); i++; } if (bulge && i < n && code(i) === 42) { v.b = val(i) || 0; i++; } verts.push(v); } else i++;
        }
        const pts = flattenBulges(verts, true);
        if (pts.length >= 3 && pts.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y))) c.geo.push(poly(layer, handle, pts, true));
      } else {
        while (i < n && code(i) !== 93) i++;
        if (i >= n) return;
        const edges = val(i); i++;
        for (let e = 0; e < edges && i < n; e++) {
          while (i < n && code(i) !== 72) i++;
          if (i >= n) return;
          const kind = val(i); i++;
          const g: Record<number, number> = {};
          while (i < n && code(i) !== 72 && code(i) !== 97 && code(i) !== 92 && code(i) !== 75) { g[code(i)] = val(i); i++; }
          if (kind === 1 && [10, 20, 11, 21].every((k) => Number.isFinite(g[k]))) c.geo.push([LINE, layer, handle, g[10], g[20], g[11], g[21]]);
          else if (kind === 2 && [10, 20, 40, 50, 51].every((k) => Number.isFinite(g[k])) && g[40] > 0) {
            const ccw = g[73] !== 0;
            c.geo.push(ccw ? [ARC, layer, handle, g[10], g[20], g[40], g[50], g[51]] : [ARC, layer, handle, g[10], g[20], g[40], g[51], g[50]]);
          }
        }
        while (i < n && code(i) !== 97) i++;
      }
      if (i < n && code(i) === 97) i++;
    }
  }

  // ── Expansion ─────────────────────────────────────────────────────────────────────────────────────────────────

  build(o: {
    layers: LayerInfo[]; units: string; readerVersion: string; fileHash: string | null; limit?: number;
    layouts: { name: string; tab: number; paper: [number, number] | null }[]; layoutName: (raw: string) => string; headerExtents: Box | null;
  }): DrawingModel {
    const limit = o.limit ?? MAX_DRAW_PRIMS;
    const layers: DrawingLayer[] = [];
    const outLayer = new Map<string, number>();
    for (const l of o.layers.slice(0, 2000)) {
      if (outLayer.has(l.name)) continue;
      outLayer.set(l.name, layers.length);
      layers.push({ name: l.name, aci: l.color, rgb: l.rgb ?? null, off: l.off, frozen: l.frozen, locked: l.locked, count: 0 });
    }
    const remap = this.layerNames.map((name) => {
      let k = outLayer.get(name);
      if (k === undefined) { k = layers.length; outLayer.set(name, k); layers.push({ name, aci: null, rgb: null, off: false, frozen: false, locked: false, count: 0 }); }
      return k;
    });
    const zero = this.layerMap.get("0") ?? -1;

    // Layouts: Model first, then the paper layouts in tab order, then any layout that holds entities but has no layout object.
    const byName = new Map<string, Container[]>();
    for (const [key, c] of this.containers) {
      if (!key.startsWith("L:")) continue;
      const nm = o.layoutName(key.slice(2));
      const a = byName.get(nm) ?? []; a.push(c); byName.set(nm, a);
    }
    const order: { name: string; paper: [number, number] | null }[] = [{ name: "Model", paper: null }];
    for (const l of [...o.layouts].sort((a, b) => a.tab - b.tab)) if (l.name !== "Model" && !order.some((x) => x.name === l.name)) order.push({ name: l.name, paper: l.paper });
    for (const nm of byName.keys()) if (!order.some((x) => x.name === nm)) order.push({ name: nm, paper: null });

    let used = 0;
    let simplified = false;
    let cur: DrawingLayout | null = null;
    const drop = () => { if (cur) cur.dropped++; simplified = true; };
    const emit = (layout: DrawingLayout) => (g: GeoPrim, m: Matrix, inheritLayer: number, owner: number): void => {
      if (used >= limit) { drop(); return; }
      const p = this.transformGeo(g, m);
      if (!p) return;
      const own = g[1];
      p[1] = remap[own === zero && inheritLayer >= 0 ? inheritLayer : own];
      p[2] = owner >= 0 ? owner : g[2];
      layers[p[1]].count++;
      layout.geo.push(p); used++;
    };
    const emitText = (layout: DrawingLayout) => (t: TextPrim, m: Matrix, inheritLayer: number, owner: number): void => {
      if (used >= limit) { drop(); return; }
      const [x, y] = apply(m, t[2], t[3]);
      if (this.kM !== m) { this.kM = m; this.kK = matrixKind(m); }
      const k = this.kK!;
      const lay = remap[t[0] === zero && inheritLayer >= 0 ? inheritLayer : t[0]];
      layers[lay].count++;
      layout.text.push([lay, owner >= 0 ? owner : t[1], x, y, t[4] * k.scale, t[5] + (k.mirrored ? -k.rotDeg : k.rotDeg), t[6], t[7]]);
      used++;
    };

    const expand = (c: Container, m: Matrix, inherit: number, owner: number, depth: number, g: ReturnType<typeof emit>, tx: ReturnType<typeof emitText>): void => {
      for (const p of c.geo) { if (used >= limit) { drop(); return; } g(p, m, inherit, owner); }
      for (const t of c.text) { if (used >= limit) { drop(); return; } tx(t, m, inherit, owner); }
      if (depth >= MAX_INSERT_DEPTH) return;
      for (const ins of c.inserts) {
        if (used >= limit) { drop(); return; }
        const own = owner >= 0 ? owner : ins.handle;
        const eff = ins.layer === zero && inherit >= 0 ? inherit : ins.layer;
        for (const t of ins.attribs) tx(t, m, inherit, own);
        const block = this.containers.get(`B:${ins.block}`);
        const hasContent = !!block && (block.geo.length > 0 || block.text.length > 0 || block.inserts.length > 0);
        if (!hasContent) {
          if (ins.fallback) { for (const p of ins.fallback.geo) g(p, m, inherit, own); for (const t of ins.fallback.text) tx(t, m, inherit, own); }
          continue;
        }
        const cs = Math.cos(ins.rot * DEG), sn = Math.sin(ins.rot * DEG);
        const cols = Math.min(ins.cols, MAX_ARRAY_COPIES), rows = Math.max(1, Math.min(ins.rows, Math.floor(MAX_ARRAY_COPIES / cols)));
        const bx = ins.proxy ? 0 : block!.base[0], by = ins.proxy ? 0 : block!.base[1];
        for (let r = 0; r < rows; r++) {
          for (let k = 0; k < cols; k++) {
            if (used >= limit) { drop(); return; }
            const ox = k * ins.dx - ins.sx * bx, oy = r * ins.dy - ins.sy * by;
            const t: Matrix = [cs * ins.sx, sn * ins.sx, -sn * ins.sy, cs * ins.sy, ins.x + cs * ox - sn * oy, ins.y + sn * ox + cs * oy];
            expand(block!, compose(m, t), eff, own, depth + 1, g, tx);
          }
        }
      }
    };

    // Paper layouts first, so a huge model space cannot use up the whole budget before they are drawn.
    const built: DrawingLayout[] = order.map((l) => ({ name: l.name, kind: l.name === "Model" ? "model" : "paper", extents: null, paper: l.paper, geo: [], text: [], dropped: 0 }));
    const sequence = [...built.filter((l) => l.kind === "paper"), ...built.filter((l) => l.kind === "model")];
    for (const layout of sequence) {
      cur = layout;
      const g = emit(layout), tx = emitText(layout);
      for (const c of byName.get(layout.name) ?? []) expand(c, IDENTITY, -1, -1, 0, g, tx);
      const b = emptyBox();
      for (const p of layout.geo) growGeo(b, p);
      for (const t of layout.text) growBox(b, t[2], t[3]);
      layout.extents = boxValid(b) ? (b.map((v) => Number(v.toFixed(4))) as Box) : null;
    }
    if (built[0].extents === null && o.headerExtents) built[0].extents = o.headerExtents;

    return { v: 1, readerVersion: o.readerVersion, units: o.units, fileHash: o.fileHash, layers, handles: this.handleList, layouts: built, simplified, primitives: used, limit };
  }

  /** A primitive placed by a matrix. A circle or arc that the matrix would turn into an ellipse becomes a polyline; a polyline with bulges keeps them only when the matrix keeps arcs round. */
  private kM: Matrix | null = null;
  private kK: ReturnType<typeof matrixKind> | null = null;
  private transformGeo(g: GeoPrim, m: Matrix): GeoPrim | null {
    if (this.kM !== m) { this.kM = m; this.kK = matrixKind(m); }
    const k = this.kK!;
    const ident = m === IDENTITY;
    const round = (x: number) => Number(x.toFixed(4));
    switch (g[0]) {
      case LINE: { const a = apply(m, g[3], g[4]), b = apply(m, g[5], g[6]); return [LINE, g[1], g[2], round(a[0]), round(a[1]), round(b[0]), round(b[1])]; }
      case CIRCLE: {
        if (k.similar) { const c = apply(m, g[3], g[4]); return [CIRCLE, g[1], g[2], round(c[0]), round(c[1]), round(g[5] * k.scale)]; }
        return poly(g[1], g[2], arcPoints(g[3], g[4], g[5], 0, 360, 7.5).slice(0, -1).map(([x, y]) => apply(m, x, y)), true).map((v, i) => (i < 4 ? v : round(v)));
      }
      case ARC: {
        if (k.similar) {
          const c = apply(m, g[3], g[4]);
          const a0 = k.mirrored ? k.rotDeg - g[7] : g[6] + k.rotDeg, a1 = k.mirrored ? k.rotDeg - g[6] : g[7] + k.rotDeg;
          return [ARC, g[1], g[2], round(c[0]), round(c[1]), round(g[5] * k.scale), round(a0), round(a1)];
        }
        return poly(g[1], g[2], arcPoints(g[3], g[4], g[5], g[6], g[7], 6).map(([x, y]) => apply(m, x, y)), false).map((v, i) => (i < 4 ? v : round(v)));
      }
      case POLY: {
        const n = Math.floor((g.length - 4) / 3);
        const hasBulge = g.some((v, i) => i >= 4 && (i - 4) % 3 === 2 && v !== 0);
        const out: GeoPrim = [POLY, g[1], g[2], g[3]];
        if (hasBulge && !k.similar && !ident) {
          const v = Array.from({ length: n }, (_, i) => ({ x: g[4 + i * 3], y: g[5 + i * 3], b: g[6 + i * 3] }));
          for (const [x, y] of flattenBulges(v, g[3] === 1)) { const q = apply(m, x, y); out.push(round(q[0]), round(q[1]), 0); }
          return out;
        }
        for (let i = 0; i < n; i++) {
          const q = ident ? [g[4 + i * 3], g[5 + i * 3]] : apply(m, g[4 + i * 3], g[5 + i * 3]);
          out.push(round(q[0]), round(q[1]), k.mirrored && !ident ? -g[6 + i * 3] || 0 : g[6 + i * 3]);
        }
        return out;
      }
      default: return null;
    }
  }
}
