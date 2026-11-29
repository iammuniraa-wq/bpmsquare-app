// The earthworks picture: an open pit, what is put back, the heaps and the haul to the tip, drawn live from a template's own inputs.
// Like generic.ts it is NOT a module a template names and it prices nothing: it only draws. A template gets it when its inputs carry
// the earthworks keys (exc_m3 with soil, backfill or tip distance), whatever the template is called and whoever owns it.
//
// Honesty: the VOLUMES are real. The pit holds exactly the excavated volume, the fill in it exactly what is put back, each heap
// exactly its volume. The pit's proportions (depth, plan shape, side steps) are assumed, so the model is marked illustrative and no
// length, width or depth of the pit is ever labelled. The excavator, truck and person are real size, to give the scale.
//
// Pure and never throws. Axes: x along the pit, z across, y up, ground at y = 0, the pit centred on the origin.

import type { DesignSlot, GeometryModel, Piece, PieceCodeInfo, SceneLabel, ScenePart } from "./types";

export const EARTHWORKS_KEY = "earthworks";

export type SoilKind = "sand" | "clay" | "rock";

export const EARTH_FAMILIES: readonly PieceCodeInfo[] = [
  { code: "PT", label: "Pit" },
  { code: "BF", label: "Backfill" },
  { code: "SP", label: "Surplus spoil" },
  { code: "IF", label: "Imported fill" },
  { code: "EQ", label: "Plant and scale" },
  { code: "RK", label: "Rock" },
  { code: "SR", label: "Soil replacement" },
  { code: "HD", label: "HDPE liner" },
  { code: "TK", label: "Tanks" },
  { code: "WW", label: "Other plant works" },
  { code: "CX", label: "Site set-up" },
];

// Surfaces painted in code by the viewer (viewer/proceduralTextures.ts): the ground, the strata on the face of the cut, the heaps.
const GROUND: Record<SoilKind, string> = { sand: "proc:sand", clay: "proc:clay", rock: "proc:rock" };
const SUBSOIL: Record<SoilKind, string> = { sand: "proc:strata_sand", clay: "proc:strata_clay", rock: "proc:strata_rock" };
const SPOIL: Record<SoilKind, string> = { sand: "proc:spoil_sand", clay: "proc:spoil_clay", rock: "proc:spoil_rock" };
const BACKFILL_COLOUR = "proc:backfill";
const IMPORT_COLOUR = "proc:granular";
const SOIL_INDEX: Record<SoilKind, number> = { sand: 0, clay: 1, rock: 2 };

export const EARTH_SLOTS: readonly DesignSlot[] = [];

/** Steps per soil: loose sand stands on wide flat benches, clay steeper, rock almost vertical. tread = bench width per metre of height. */
const BENCH: Record<SoilKind, { tiers: number; tread: number }> = {
  sand: { tiers: 4, tread: 1.5 },
  clay: { tiers: 3, tread: 0.7 },
  rock: { tiers: 2, tread: 0.15 },
};

const MAX_M3 = 10_000_000;
const PLAN_ASPECT = 1.5;
const DEPTH_FACTOR = 0.3;
const MIN_DEPTH_M = 0.15;
const MAX_DEPTH_M = 15;
/** Height of a loose heap per metre of its radius (about 35 degrees). */
const HEAP_SLOPE = 0.7;
/** The viewer stands back 2.5 x (w + d) / 2: this share of the reach frames the site without wasting the view. */
const VIEW_FIT = 0.7;
const DP = 3;
const r3 = (x: number): number => Math.round(x * 10 ** DP) / 10 ** DP;

const pos = (v: unknown, max = MAX_M3): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.min(v, max) : 0);

/** True when a template's inputs are an earthworks job: a volume to excavate plus at least one of soil, put back, tip distance. */
export function isEarthworks(inputKeys: readonly string[]): boolean {
  const k = new Set(inputKeys);
  return k.has("exc_m3") && (k.has("soil_type") || k.has("backfill_m3") || k.has("dump_km"));
}

/** The soil from the chosen option: its key when it names one, else its number (the starters use 1, 1.4, 2.5; rock is above 2). */
export function soilKindOf(value: unknown, optionValue?: number): SoilKind {
  const s = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (/rock|stone/.test(s)) return "rock";
  if (/clay/.test(s)) return "clay";
  if (/sand|loose|soil/.test(s)) return "sand";
  const n = typeof value === "number" ? value : optionValue;
  if (typeof n === "number" && Number.isFinite(n)) return n > 2 ? "rock" : n > 1.2 ? "clay" : "sand";
  return "sand";
}

export type EarthFigures = {
  exc: number; backfill: number; importFill: number; dumpKm: number;
  /** max(0, exc - backfill) x swell: the template's own "tip" rule. `loose` says a swell factor was applied. */
  surplus: number; loose: boolean;
};

export function earthFigures(values: Readonly<Record<string, unknown>>, swell?: number): EarthFigures {
  const exc = pos(values.exc_m3);
  const backfill = pos(values.backfill_m3);
  // A package that also digs out poor soil (area x depth) carts that away too: the same sum as its own "tip" rule.
  const dugOut = pos(values.repl_area_m2) * pos(values.repl_depth_m, 100);
  const f = typeof swell === "number" && Number.isFinite(swell) && swell > 0 ? swell : 1;
  return {
    exc, backfill, importFill: pos(values.import_fill_m3), dumpKm: pos(values.dump_km, 100000),
    surplus: Math.max(0, exc + dugOut - backfill) * f, loose: f !== 1,
  };
}

const PART_WORDS: readonly { key: string; re: RegExp }[] = [
  { key: "soil_replacement", re: /soil\s+replac|replacement\s+(of\s+)?(soil|fill)|replace\w*\s+(poor|unsuitable|soft)|unsuitable\s+(soil|material)/i },
  { key: "waterproofing", re: /water\s*-?proof|tanking/i },
  { key: "hdpe", re: /hdpe|geo\s*-?membrane|\bliner\b|lining\s+membrane/i },
  { key: "geotextile", re: /geo\s*-?textile/i },
  { key: "testing", re: /water\s*-?tight|leak\w*\s+test|tank\w*\s+test|test\w*\s+(of\s+)?(the\s+)?tank|hydro\w*\s*-?test|\btest(ing|s)?\b/i },
  { key: "concrete", re: /concrete|reinforc|formwork|blinding|rebar/i },
  { key: "earthworks", re: /excavat|earth\s*-?works?|\bbackfill|cart\w*\s+away|disposal\s+of\s+(surplus|spoil)/i },
];

/** The one part a text clearly names, among the parts the picture has. Two parts named, or none, gives null: the whole site opens. */
export function partForText(text: string | null | undefined, partKeys: readonly string[]): string | null {
  if (!text) return null;
  const hits = PART_WORDS.filter((w) => partKeys.includes(w.key) && w.re.test(text)).map((w) => w.key);
  // "HDPE membrane" also reads as a membrane; the liner wins only when waterproofing is not named.
  return hits.length === 1 ? hits[0] : null;
}

/** A figure as a label shows it: thousands separated, at most one decimal. */
export const fig = (n: number): string => n.toLocaleString("en-GB", { maximumFractionDigits: n < 100 ? 1 : 0 });

type Pit = { depth: number; h: number; tiers: { l: number; w: number }[] };

/** A stepped pit whose volume is exactly `v`: the bottom is sized so that the tiers add up to it. */
export function pitFor(v: number, soil: SoilKind): Pit {
  const { tiers: n, tread } = BENCH[soil];
  const depth = Math.max(MIN_DEPTH_M, Math.min(MAX_DEPTH_M, DEPTH_FACTOR * Math.cbrt(v)));
  const h = depth / n;
  const b = tread * h;
  const vol = (w0: number): number => {
    let s = 0;
    for (let k = 0; k < n; k++) s += (PLAN_ASPECT * w0 + 2 * b * k) * (w0 + 2 * b * k) * h;
    return s;
  };
  let lo = 0;
  let hi = Math.max(1, Math.sqrt(v / depth));
  while (vol(hi) < v) hi *= 2;
  for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; if (vol(mid) < v) lo = mid; else hi = mid; }
  const w0 = Math.max(0.02, (lo + hi) / 2);
  return { depth, h, tiers: Array.from({ length: n }, (_, k) => ({ l: PLAN_ASPECT * w0 + 2 * b * k, w: w0 + 2 * b * k })) };
}

const heap = (v: number): { r: number; h: number } => {
  const r = Math.cbrt((3 * v) / (Math.PI * HEAP_SLOPE));
  return { r, h: r * HEAP_SLOPE };
};

/** One more work drawn behind the pit, laid out around its own centre (x across, z deep); the earthworks picture places it. */
export type EarthGroup = { key: string; label: string; inputs: string[]; pieces: Omit<Piece, "id">[]; labels: SceneLabel[]; width: number; depth: number };

export const EARTH_INPUTS = ["exc_m3", "soil_type", "backfill_m3", "import_fill_m3", "dump_km"];

export type EarthArgs = {
  values: Readonly<Record<string, unknown>>;
  soil?: SoilKind;
  /** The template's "loose volume of spoil per m3 in place" rate, when it has one. */
  swell?: number;
  /** Codes of the estimate's cost lines, so a piece can say which lines it stands for. */
  lineCodes?: readonly string[];
  /** More works drawn in a row behind the pit (the wastewater plant items); given the z of the row's front edge. */
  extras?: (values: Readonly<Record<string, unknown>>, soil: number) => EarthGroup[];
  /** Words that say what the estimate is for (its name, taken from the BOQ line): the part they clearly name opens in view. */
  hint?: string;
};

/** No volume to excavate gives a model with no pieces, which the caller reads as "draw the usual picture instead". */
export function layoutEarthworks(a: EarthArgs): GeometryModel {
  const soil = a.soil ?? soilKindOf(a.values.soil_type);
  const f = earthFigures(a.values, a.swell);
  const has = new Set(a.lineCodes ?? []);
  const linesOf = (...codes: string[]): string[] | undefined => { const l = codes.filter((c) => has.has(c)); return l.length ? l : undefined; };
  const stepNames = ["Site", "Dig", "Cart away", "Backfill"];
  const base: GeometryModel = {
    geometry: EARTHWORKS_KEY, pieces: [], w: 0, d: 0, step_names: stepNames, warnings: [], families: EARTH_FAMILIES, slots: EARTH_SLOTS,
    view_min_dist: 14, illustrative: true, live: true,
  };
  if (f.exc <= 0) return base;

  const pit = pitFor(f.exc, soil);
  const n = pit.tiers.length;
  const top = pit.tiers[n - 1];
  const hx = top.l / 2;
  const hz = top.w / 2;
  const drafts: Omit<Piece, "id">[] = [];
  const labels: SceneLabel[] = [];
  const box = (code: string, step: number, x: number, y: number, z: number, w: number, h: number, t: number, colour: string, extra: Partial<Piece> = {}): void => {
    drafts.push({ code, kind: "box", step, floor: 0, pos: [x, y, z], dims: { w: Math.max(0.01, w), h: Math.max(0.01, h), t: Math.max(0.01, t) }, vol: 0, area: 0, colour, ...extra });
  };
  const equip = (code: string, step: number, item: string, x: number, z: number, w: number, h: number, t: number, colour: string, extra: Partial<Piece> = {}): void => {
    drafts.push({ code, kind: "equip", item, step, floor: 0, pos: [x, h / 2, z], dims: { w, h, t }, vol: 0, area: 0, colour, ...extra });
  };

  // The pit: its floor, then for each tier below the top one the bench that steps out to the next tier.
  const sub = SUBSOIL[soil];
  const excLines = linesOf("exc", "rock", "ew_exc", "ew_rock");
  const cap = GROUND[soil];
  box("PT", 0, 0, -pit.depth - 0.25, 0, pit.tiers[0].l, 0.5, pit.tiers[0].w, sub, { vol: f.exc, lines: excLines, cap });
  for (let k = 0; k < n - 1; k++) {
    const inner = pit.tiers[k];
    const outer = pit.tiers[k + 1];
    const topY = -pit.depth + (k + 1) * pit.h;
    const hgt = (k + 1) * pit.h + 0.5;
    const y = topY - hgt / 2;
    const bz = (outer.w - inner.w) / 2;
    const bx = (outer.l - inner.l) / 2;
    box("PT", 0, 0, y, -(inner.w + bz) / 2, outer.l, hgt, bz, sub, { lines: excLines, cap });
    box("PT", 0, 0, y, (inner.w + bz) / 2, outer.l, hgt, bz, sub, { lines: excLines, cap });
    box("PT", 0, -(inner.l + bx) / 2, y, 0, bx, hgt, inner.w, sub, { lines: excLines, cap });
    box("PT", 0, (inner.l + bx) / 2, y, 0, bx, hgt, inner.w, sub, { lines: excLines, cap });
  }

  // Rock shows as rock: broken blocks on the pit floor, and the breaker stands by.
  if (soil === "rock") {
    const fl = pit.tiers[0];
    for (let i = 0; i < 7; i++) {
      const s = 0.7 + ((i * 37) % 5) * 0.22;
      const x = (((i * 53) % 9) / 9 - 0.45) * fl.l * 0.8;
      const z = (((i * 29) % 7) / 7 - 0.4) * fl.w * 0.8;
      if (s < Math.min(fl.l, fl.w)) box("RK", 1, x, -pit.depth + s * 0.35, z, s, s * 0.7, s * 0.85, "#4d5156", { rot: i * 0.9, lines: linesOf("rock", "ew_rock") });
    }
  }

  // What is put back: the pit filled from the bottom, tier by tier, to exactly that volume.
  let left = Math.min(f.backfill, f.exc);
  let fillTop = -pit.depth;
  for (let k = 0; k < n && left > 1e-9; k++) {
    const t = pit.tiers[k];
    const full = t.l * t.w * pit.h;
    const fh = pit.h * Math.min(1, left / full);
    const y0 = -pit.depth + k * pit.h;
    box("BF", 3, 0, y0 + fh / 2, 0, t.l - 0.02, fh, t.w - 0.02, BACKFILL_COLOUR, { vol: Math.min(left, full), lines: linesOf("bkf", "ew_bkf") });
    left -= full;
    fillTop = y0 + fh;
  }

  // Scale: an excavator and a person at the pit edge, real size whatever the volume.
  const edgeZ = hz + 4.5;
  equip("EQ", 0, "site_excavator", -Math.min(hx * 0.4, 12), edgeZ, 9.5, 3.1, 2.9, "#f2b705", { rot: Math.PI, lines: linesOf("exc", "ew_exc") });
  equip("EQ", 0, "site_person", -Math.min(hx * 0.4, 12) + 7.5, edgeZ + 0.5, 0.55, 1.75, 0.32, "#f08c00", { rot: 2.4 });
  // A barrier round the edge of the cut. Dressing: it stands for no quantity.
  equip("CX", 0, "site_barrier", 0, 0, top.l + 3, 1.1, top.w + 3, "#f76707");
  if (soil === "rock") equip("EQ", 1, "site_breaker", -Math.min(hx * 0.4, 12) - 12, edgeZ, 9.5, 3.1, 2.9, "#c0392b", { rot: Math.PI, lines: linesOf("rock", "ew_rock") });

  let gateZ = edgeZ;
  let maxX = hx + 2;
  let minX = -hx - 2;
  let maxZ = edgeZ + 4;
  let minZ = -hz - 2;

  // Surplus spoil: a loose heap of exactly the carted volume, a truck on the haul road and the distance to the tip.
  if (f.surplus > 0) {
    const s = heap(f.surplus);
    const cx = hx + 6 + s.r;
    equip("SP", 1, "site_heap", cx, 0, 2 * s.r, s.h, 2 * s.r, SPOIL[soil], { vol: f.surplus, lines: linesOf("cart", "tip", "ew_cart", "ew_tip") });
    labels.push({ text: `To tip ${fig(f.surplus)} m³${f.loose ? " loose" : ""}`, at: [cx, s.h + 1.5, 0], step: 1 });
    const roadZ = s.r + 5;
    // The road only hints at the haul: longer for a farther tip, never to scale (the label carries the real distance).
    const road = 16 + 34 * (1 - Math.exp(-f.dumpKm / 40));
    const x0 = cx - 6;
    box("EQ", 2, x0 + road / 2, 0.03, roadZ, road, 0.06, 5, "proc:road", { lines: linesOf("cart", "ew_cart") });
    gateZ = roadZ;
    equip("EQ", 2, "site_truck", x0 + 5 + (road - 12) * 0.6, roadZ, 8, 3.2, 2.5, "#f08c00", { rot: 0, lines: linesOf("cart", "ew_cart") });
    equip("EQ", 2, "site_sign", x0 + road + 0.6, roadZ, 0.3, 3, 2.4, "#1c7ed6");
    labels.push({ text: f.dumpKm > 0 ? `Tip ${fig(f.dumpKm)} km` : "Tip on site", at: [x0 + road + 0.6, 4.6, roadZ], step: 2 });
    maxX = Math.max(maxX, cx + s.r, x0 + road + 2);
    maxZ = Math.max(maxZ, roadZ + 4);
    minZ = Math.min(minZ, -s.r);
  }

  // Imported fill: its own heap on the other side.
  if (f.importFill > 0) {
    const s = heap(f.importFill);
    const cx = -hx - 6 - s.r;
    equip("IF", 3, "site_heap", cx, 0, 2 * s.r, s.h, 2 * s.r, IMPORT_COLOUR, { vol: f.importFill, lines: linesOf("fill", "ew_fill") });
    labels.push({ text: `Imported fill ${fig(f.importFill)} m³`, at: [cx, s.h + 1.5, 0], step: 3 });
    minX = Math.min(minX, cx - s.r);
    maxZ = Math.max(maxZ, s.r);
    minZ = Math.min(minZ, -s.r);
  }

  // The site office: two cabins and the people by them, clear of the heaps. Dressing, like the barrier.
  const importR = f.importFill > 0 ? heap(f.importFill).r : 0;
  const camp = { x: -Math.min(hx * 0.4, 12) - (soil === "rock" ? 26 : 15), z: Math.max(edgeZ + 8, importR + 6) };
  equip("CX", 0, "site_cabin", camp.x, camp.z, 6, 2.6, 2.4, "#f1f3f5");
  equip("CX", 0, "site_cabin", camp.x - 7, camp.z, 6, 2.6, 2.4, "#f1f3f5");
  equip("CX", 0, "site_person", camp.x + 4.5, camp.z + 1.5, 0.55, 1.75, 0.32, "#d6f000", { rot: 0.6 });
  equip("CX", 0, "site_person", camp.x + 5.4, camp.z + 2.1, 0.55, 1.75, 0.32, "#f08c00", { rot: 3.6 });
  minX = Math.min(minX, camp.x - 11);
  maxZ = Math.max(maxZ, camp.z + 4);

  // Captions are listed by importance: when two would overlap on screen the later one gives way.
  labels.unshift({ text: `Excavate ${fig(f.exc)} m³ · ${soil}`, at: [0, 2.2, -hz], step: 0 });
  if (f.backfill > 0) labels.splice(1, 0, { text: `Put back ${fig(f.backfill)} m³`, at: [0, fillTop + 1.2, hz * 0.25], step: 3 });

  const earthReach = Math.max(maxX, -minX, maxZ, -minZ);
  const earthCount = drafts.length;
  const groups = (a.extras?.(a.values, SOIL_INDEX[soil]) ?? []).filter((g) => g.pieces.length > 0);
  const placed: { g: EarthGroup; x: number; z: number; from: number; to: number }[] = [];
  if (groups.length > 0) {
    const GAP = 8;
    const total = groups.reduce((sum, g) => sum + g.width, 0) + GAP * (groups.length - 1);
    const deep = groups.reduce((m, g) => Math.max(m, g.depth), 0);
    const zc = minZ - GAP - deep / 2;
    let x = -total / 2;
    for (const g of groups) {
      const xc = x + g.width / 2;
      const from = drafts.length;
      for (const p of g.pieces) drafts.push({ ...p, pos: [p.pos[0] + xc, p.pos[1], p.pos[2] + zc] });
      for (const l of g.labels) labels.push({ ...l, part: g.key, at: [l.at[0] + xc, l.at[1], l.at[2] + zc] });
      placed.push({ g, x: xc, z: zc, from, to: drafts.length });
      x += g.width + GAP;
    }
    minZ = zc - deep / 2;
    maxX = Math.max(maxX, total / 2);
    minX = Math.min(minX, -total / 2);
  }

  // The perimeter fence frames the whole site, with its gate where the haul road leaves. Dressing.
  const FENCE = 9;
  drafts.push({
    code: "CX", kind: "equip", item: "site_fence", step: 0, floor: 0, colour: "#9aa3ab",
    pos: [(minX + maxX) / 2, 1.1, (minZ + maxZ) / 2], dims: { w: maxX - minX + 2 * FENCE, h: 2.2, t: maxZ - minZ + 2 * FENCE }, vol: 0, area: 0,
    spec: { gate_z: gateZ - (minZ + maxZ) / 2 },
  });
  maxX += FENCE; minX -= FENCE; maxZ += FENCE; minZ -= FENCE;

  const reach = Math.max(maxX, -minX, maxZ, -minZ);
  const grid = reach > 600 ? 100 : reach > 120 ? 50 : 10;

  for (const d of drafts) if (d.code === "CX") d.dressing = true;
  const counts: Record<string, number> = {};
  const pieces: Piece[] = drafts.map((d) => {
    counts[d.code] = (counts[d.code] ?? 0) + 1;
    const i = counts[d.code];
    return {
      ...d, id: `${d.code}-${i < 10 ? "0" : ""}${i}`, pos: [r3(d.pos[0]), r3(d.pos[1]), r3(d.pos[2])],
      dims: { w: r3(d.dims.w), h: r3(d.dims.h), t: r3(d.dims.t) }, vol: r3(d.vol),
    };
  });

  const parts: ScenePart[] = [
    { key: "earthworks", label: "Earthworks", inputs: EARTH_INPUTS, marks: pieces.slice(0, earthCount).map((p) => p.id), center: [0, 0, 0], radius: r3(earthReach) },
    ...placed.map(({ g, x, z, from, to }) => ({
      key: g.key, label: g.label, inputs: g.inputs, marks: pieces.slice(from, to).map((p) => p.id),
      center: [r3(x), 0, r3(z)] as [number, number, number], radius: r3(Math.max(4, Math.hypot(g.width, g.depth) / 2)),
    })),
  ];
  for (const l of labels) if (!l.part) l.part = "earthworks";
  // On a site with several parts the whole view names the parts; a part's figures show when it is the one in view.
  if (parts.length > 1) for (const p of parts) labels.push({ text: p.label, at: [p.center[0], 2.5, p.center[2]], step: 0, part: p.key, name: true });
  const open = parts.length > 1 ? partForText(a.hint, parts.map((p) => p.key)) : null;
  const drawn: Record<string, string | number | boolean> = { soil };
  for (const [k, v] of Object.entries(a.values)) if (typeof v === "number" || typeof v === "string" || typeof v === "boolean") drawn[k] = v;

  return {
    ...base, pieces, w: r3(reach * VIEW_FIT), d: r3(reach * VIEW_FIT), labels, parts, drawn_from: drawn,
    ...(open ? { open_part: open } : {}),
    site: { ground: GROUND[soil], hole: [r3(top.l), r3(top.w)], depth: r3(pit.depth), grid_m: grid, reach: r3(reach) },
    inputs: { exc_m3: f.exc, backfill_m3: f.backfill, import_fill_m3: f.importFill, dump_km: f.dumpKm, surplus_m3: r3(f.surplus) },
  };
}
