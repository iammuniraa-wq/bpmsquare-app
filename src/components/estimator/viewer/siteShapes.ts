// How the things on a live site are drawn (the earthworks and plant pictures): the heaps, the machines and people that give the
// scale, the site set-up round the work, and the plant works (tanks under test, the lined lagoon, starter bars, rolls).
// Each is one piece, so however many tanks or liner strips it holds it costs one draw call per material. Machines face +x.
// Sizes that are figures of the estimate (a heap's volume, a tank's water, the liner's area) come from the piece; everything
// else here is dressing.

import * as THREE from "three";
import type { Parts } from "./equipmentParts";
import type { Shape, ShapeDims, ShapeMaterials } from "./equipmentShapes";

const TYRE = "#1f2226";
const DARK = "#2a2e33";
const WHITE = "#f4f5f6";
const STEEL = "#8d959c";
const SAFETY = "#f2c200";
const SOILS = ["sand", "clay", "rock"] as const;

/** A loose heap: a cone of the piece's radius and height with an uneven foot and face, textured in metres. */
function heapGeometry(r: number, h: number): THREE.BufferGeometry {
  const S = 36;
  const R = 9;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= R; i++) {
    const t = i / R;
    for (let j = 0; j <= S; j++) {
      const a = (j / S) * Math.PI * 2;
      const lobe = 1 + t * (0.07 * Math.sin(3 * a + 1.3) + 0.045 * Math.sin(7 * a + 0.4) + 0.025 * Math.sin(13 * a + 2.1));
      const x = Math.cos(a) * r * t * lobe;
      const z = Math.sin(a) * r * t * lobe;
      // A cone, rounded a little at the crown and with shallow gullies down the face.
      const y = h * (1 - t) * (1 - 0.06 * (1 - t)) + (i > 0 && i < R ? h * 0.018 * Math.sin(5 * a + i * 1.7) : 0);
      pos.push(x, Math.max(0, y), z);
      uv.push(x, z);
    }
  }
  for (let i = 0; i < R; i++) for (let j = 0; j < S; j++) {
    const a = i * (S + 1) + j;
    const b = a + S + 1;
    idx.push(a, a + 1, b, b, a + 1, b + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

const siteHeap: Shape = (p, { w, h }, m) => {
  p.geo(m.body, heapGeometry(w / 2, h), 0, -h / 2, 0);
};

/** A long prism with a trapezoid section (a bund, a ramp): `base` wide at the foot, `top` wide at the crest, lying along z. */
function bundGeometry(base: number, top: number, h: number, len: number): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(-base / 2, 0); s.lineTo(base / 2, 0); s.lineTo(top / 2, h); s.lineTo(-top / 2, h); s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: len, bevelEnabled: false, steps: 1 });
  g.translate(0, 0, -len / 2);
  return g;
}

const digger = (p: Parts, { w, h, t }: ShapeDims, m: ShapeMaterials, breaker: boolean): void => {
  const y0 = -h / 2;
  // Undercarriage: two tracks with their idlers, and the slew ring.
  for (const s of [-1, 1]) {
    p.box(m.c(TYRE), w * 0.42, h * 0.2, t * 0.2, -w * 0.2, y0 + h * 0.11, s * t * 0.38);
    p.cylZ(m.c(TYRE), h * 0.11, t * 0.2, -w * 0.41, y0 + h * 0.11, s * t * 0.38);
    p.cylZ(m.c(TYRE), h * 0.11, t * 0.2, w * 0.01, y0 + h * 0.11, s * t * 0.38);
  }
  p.box(m.c(DARK), w * 0.3, h * 0.08, t * 0.55, -w * 0.2, y0 + h * 0.25, 0);
  // The house, counterweight, engine cover and cab.
  p.box(m.body, w * 0.4, h * 0.32, t * 0.9, -w * 0.23, y0 + h * 0.46, 0);
  p.box(m.c(DARK), w * 0.07, h * 0.3, t * 0.86, -w * 0.45, y0 + h * 0.45, 0);
  p.box(m.c(DARK), w * 0.2, h * 0.05, t * 0.5, -w * 0.3, y0 + h * 0.645, -t * 0.15);
  p.box(m.body, w * 0.13, h * 0.3, t * 0.36, -w * 0.11, y0 + h * 0.76, t * 0.24);
  p.box(m.glass, w * 0.135, h * 0.2, t * 0.3, -w * 0.105, y0 + h * 0.79, t * 0.25);
  p.box(m.c(DARK), w * 0.14, h * 0.025, t * 0.38, -w * 0.11, y0 + h * 0.92, t * 0.24);
  // Boom rising forward, stick coming down, then the bucket or the breaker.
  p.beam(m.body, w * 0.4, h * 0.13, t * 0.13, w * 0.1, y0 + h * 0.84, -t * 0.08, 0, 0, 0.42);
  p.beam(m.body, w * 0.3, h * 0.1, t * 0.11, w * 0.37, y0 + h * 0.66, -t * 0.08, 0, 0, -1.02);
  p.beam(m.c("#c9ccd0"), w * 0.2, h * 0.035, t * 0.035, w * 0.02, y0 + h * 0.8, -t * 0.08, 0, 0, 0.75); // boom ram
  if (breaker) {
    p.box(m.c(DARK), w * 0.07, h * 0.3, t * 0.16, w * 0.455, y0 + h * 0.24, -t * 0.08);
    p.cyl(m.metal, w * 0.007, w * 0.012, h * 0.16, w * 0.455, y0 + h * 0.06, -t * 0.08);
  } else {
    p.beam(m.c(DARK), w * 0.13, h * 0.2, t * 0.32, w * 0.44, y0 + h * 0.2, -t * 0.08, 0, 0, -0.35);
    for (let i = -2; i <= 2; i++) p.box(m.metal, w * 0.012, h * 0.06, t * 0.02, w * 0.5, y0 + h * 0.08, -t * 0.08 + i * t * 0.07);
  }
};
const siteExcavator: Shape = (p, d, m) => digger(p, d, m, false);
const siteBreaker: Shape = (p, d, m) => digger(p, d, m, true);

const siteTruck: Shape = (p, { w, h, t }, m) => {
  const y0 = -h / 2;
  const r = h * 0.17;
  for (const x of [-w * 0.3, -w * 0.13, w * 0.33]) for (const s of [-1, 1]) {
    p.cylZ(m.c(TYRE), r, t * 0.2, x, y0 + r, s * t * 0.39);
    p.cylZ(m.c("#b9bec3"), r * 0.45, t * 0.21, x, y0 + r, s * t * 0.39);
  }
  p.box(m.c(DARK), w * 0.92, h * 0.07, t * 0.62, 0, y0 + r * 1.95, 0); // chassis
  // The tipper body: floor, two sides, the headboard, and the load heaped in it.
  p.box(m.body, w * 0.62, h * 0.06, t, -w * 0.17, y0 + h * 0.41, 0);
  for (const s of [-1, 1]) p.box(m.body, w * 0.62, h * 0.34, t * 0.05, -w * 0.17, y0 + h * 0.6, s * t * 0.475);
  p.box(m.body, w * 0.03, h * 0.46, t, w * 0.135, y0 + h * 0.64, 0);
  p.box(m.body, w * 0.03, h * 0.34, t, -w * 0.47, y0 + h * 0.6, 0);
  p.sphere(m.c("proc:spoil_sand"), 1, -w * 0.17, y0 + h * 0.62, 0, w * 0.28, h * 0.22, t * 0.42);
  // The cab.
  p.box(m.c(WHITE), w * 0.2, h * 0.5, t * 0.92, w * 0.33, y0 + h * 0.62, 0);
  p.box(m.glass, w * 0.02, h * 0.2, t * 0.78, w * 0.432, y0 + h * 0.73, 0);
  for (const s of [-1, 1]) p.box(m.glass, w * 0.1, h * 0.18, t * 0.02, w * 0.35, y0 + h * 0.73, s * t * 0.462);
  p.box(m.c(DARK), w * 0.03, h * 0.12, t * 0.94, w * 0.445, y0 + h * 0.4, 0); // bumper
};

const sitePerson: Shape = (p, { w, h, t }, m) => {
  const y0 = -h / 2;
  for (const s of [-1, 1]) p.box(m.c("#2b3a55"), w * 0.3, h * 0.47, t * 0.6, s * w * 0.2, y0 + h * 0.235, 0);
  p.box(m.body, w * 0.8, h * 0.36, t, 0, y0 + h * 0.65, 0); // hi-vis vest
  for (const s of [-1, 1]) p.box(m.body, w * 0.16, h * 0.32, t * 0.5, s * w * 0.48, y0 + h * 0.65, 0);
  p.box(m.c("#e9edf0"), w * 0.82, h * 0.04, t * 1.02, 0, y0 + h * 0.62, 0); // reflective band
  p.sphere(m.c("#d9a57c"), h * 0.07, 0, y0 + h * 0.9, 0);
  p.cyl(m.c(WHITE), h * 0.055, h * 0.08, h * 0.05, 0, y0 + h * 0.965, 0); // the helmet
};

const siteSign: Shape = (p, { w, h, t }, m) => {
  p.cyl(m.metal, 0.06, 0.06, h, 0, 0, 0);
  p.box(m.body, w * 0.4, h * 0.34, t, 0, h * 0.3, 0);
  p.box(m.c(WHITE), w * 0.42, h * 0.08, t * 0.7, 0, h * 0.3, 0);
};

/** Posts and two tapes round the edge of an excavation. */
const siteBarrier: Shape = (p, { w, h, t }, m) => {
  const y0 = -h / 2;
  const post = (x: number, z: number) => { p.box(m.body, 0.09, h, 0.09, x, 0, z); p.box(m.c(DARK), 0.4, 0.06, 0.4, x, y0 + 0.03, z); };
  const nx = Math.max(2, Math.min(26, Math.round(w / 4)));
  const nz = Math.max(2, Math.min(26, Math.round(t / 4)));
  for (let i = 0; i <= nx; i++) for (const s of [-1, 1]) post(-w / 2 + (i / nx) * w, s * t / 2);
  for (let i = 1; i < nz; i++) for (const s of [-1, 1]) post(s * w / 2, -t / 2 + (i / nz) * t);
  for (const y of [y0 + h * 0.9, y0 + h * 0.5]) {
    const tape = y > 0 ? m.c(WHITE) : m.body;
    for (const s of [-1, 1]) { p.box(tape, w, 0.07, 0.025, 0, y, s * t / 2); p.box(tape, 0.025, 0.07, t, s * w / 2, y, 0); }
  }
};

/** The site's perimeter fence: posts and panels of mesh, with the gap of a gate on the +x side where the haul road leaves. */
const siteFence: Shape = (p, { w, h, t }, m, s) => {
  const y0 = -h / 2;
  const gateZ = s.gate_z ?? 0;
  const gateHalf = 5;
  const nx = Math.max(2, Math.min(60, Math.round(w / 6)));
  const nz = Math.max(2, Math.min(60, Math.round(t / 6)));
  const post = (x: number, z: number) => p.box(m.metal, 0.08, h, 0.08, x, 0, z);
  for (let i = 0; i <= nx; i++) for (const sd of [-1, 1]) post(-w / 2 + (i / nx) * w, sd * t / 2);
  for (let i = 1; i < nz; i++) {
    const z = -t / 2 + (i / nz) * t;
    post(-w / 2, z);
    if (Math.abs(z - gateZ) > gateHalf) post(w / 2, z);
  }
  const mesh = m.c("proc:fence_mesh");
  for (const sd of [-1, 1]) {
    p.box(mesh, w, h * 0.92, 0.02, 0, 0, sd * t / 2);
    p.box(m.metal, w, 0.05, 0.05, 0, y0 + h, sd * t / 2);
  }
  p.box(mesh, 0.02, h * 0.92, t, -w / 2, 0, 0);
  p.box(m.metal, 0.05, 0.05, t, -w / 2, y0 + h, 0);
  // The +x side in two runs, either side of the gate.
  const a = gateZ - gateHalf + t / 2;
  const b = t / 2 - (gateZ + gateHalf);
  if (a > 0.5) { p.box(mesh, 0.02, h * 0.92, a, w / 2, 0, -t / 2 + a / 2); p.box(m.metal, 0.05, 0.05, a, w / 2, y0 + h, -t / 2 + a / 2); }
  if (b > 0.5) { p.box(mesh, 0.02, h * 0.92, b, w / 2, 0, t / 2 - b / 2); p.box(m.metal, 0.05, 0.05, b, w / 2, y0 + h, t / 2 - b / 2); }
  for (const sd of [-1, 1]) p.box(m.c(SAFETY), 0.14, h * 1.1, 0.14, w / 2, h * 0.05, gateZ + sd * gateHalf);
};

const siteCabin: Shape = (p, { w, h, t }, m) => {
  const y0 = -h / 2;
  p.box(m.body, w, h * 0.86, t, 0, y0 + h * 0.5, 0);
  p.box(m.c("#5d6770"), w * 1.03, h * 0.07, t * 1.06, 0, y0 + h * 0.965, 0); // roof
  for (const x of [-w * 0.42, w * 0.42]) for (const z of [-t * 0.4, t * 0.4]) p.box(m.c(DARK), 0.2, h * 0.07, 0.2, x, y0 + h * 0.035, z);
  p.box(m.c("#3d6a8a"), w * 0.14, h * 0.62, 0.05, -w * 0.3, y0 + h * 0.4, t / 2 + 0.01); // door
  for (const x of [0, w * 0.26]) p.box(m.glass, w * 0.18, h * 0.3, 0.05, x, y0 + h * 0.58, t / 2 + 0.01);
  p.box(m.c("#c9ccd0"), 0.7, 0.45, 0.3, w * 0.36, y0 + h * 0.66, -t / 2 - 0.15); // air conditioner
  p.box(m.c("#1c7ed6"), w, h * 0.06, t * 1.005, 0, y0 + h * 0.2, 0); // the stripe
};

/** A roller compactor: the steel drum in front, the engine and cab behind on two tyres. */
const siteRoller: Shape = (p, { w, h, t }, m) => {
  const y0 = -h / 2;
  const r = h * 0.26;
  p.cylZ(m.c("#9aa0a6"), r, t * 0.94, w * 0.3, y0 + r, 0);
  for (const s of [-1, 1]) { p.cylZ(m.c(TYRE), r, t * 0.24, -w * 0.3, y0 + r, s * t * 0.34); p.box(m.body, w * 0.34, h * 0.08, t * 0.05, w * 0.3, y0 + r, s * t * 0.5); }
  p.box(m.body, w * 0.5, h * 0.3, t * 0.7, -w * 0.18, y0 + h * 0.46, 0);
  p.box(m.c(DARK), w * 0.2, h * 0.05, t * 0.72, -w * 0.3, y0 + h * 0.635, 0);
  for (const x of [-w * 0.02, w * 0.14]) for (const s of [-1, 1]) p.box(m.c(DARK), 0.07, h * 0.36, 0.07, x, y0 + h * 0.8, s * t * 0.3);
  p.box(m.body, w * 0.22, h * 0.04, t * 0.72, w * 0.06, y0 + h * 0.98, 0); // canopy
  p.box(m.c(DARK), w * 0.1, h * 0.14, t * 0.4, w * 0.02, y0 + h * 0.66, 0); // seat
};

/**
 * The tanks under test, all in one piece: `n` round concrete tanks of inner radius `r` in rows, each filled with test water to
 * `water_h` (so each holds exactly the test water), with a walkway and handrail across, a ladder, and a fill main along each row.
 */
const siteTanks: Shape = (p, { h }, m, s) => {
  const n = Math.max(1, Math.round(s.n ?? 1));
  const cols = Math.max(1, Math.round(s.cols ?? 1));
  const rows = Math.max(1, Math.ceil(n / cols));
  const r = s.r ?? 5;
  const pitch = s.pitch ?? 2 * r + 2;
  const waterH = s.water_h ?? h - 0.8;
  const floor = 0.3;
  const wall = Math.max(0.3, Math.min(0.6, r * 0.06));
  const ro = r + wall;
  const y0 = -h / 2;
  const water = m.c("proc:water");
  const pipe = m.c("#3f7391");
  const seg = n > 20 ? 20 : 28;
  for (let i = 0; i < n; i++) {
    const cx = ((i % cols) - (cols - 1) / 2) * pitch;
    const cz = (Math.floor(i / cols) - (rows - 1) / 2) * pitch;
    // The wall in one turned profile: outer face up, the rim, the inner face down to the floor.
    const lathe = new THREE.LatheGeometry([new THREE.Vector2(ro, 0), new THREE.Vector2(ro, h), new THREE.Vector2(r, h), new THREE.Vector2(r, floor)], seg);
    const uv = lathe.attributes.uv as THREE.BufferAttribute;
    for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getX(k) * 2 * Math.PI * ro, uv.getY(k) * (2 * h + wall));
    p.geo(m.body, lathe, cx, y0, cz);
    p.cyl(m.body, r, r, floor, cx, y0 + floor / 2, cz);
    p.cyl(water, r * 0.998, r * 0.998, 0.05, cx, y0 + floor + waterH, cz);
    // A walkway across the top with a handrail each side, and a ladder up to it.
    const span = 2 * ro + 1.2;
    p.box(m.c(STEEL), span, 0.08, 1, cx, y0 + h + 0.05, cz);
    for (const sd of [-1, 1]) {
      p.box(m.c(SAFETY), span, 0.05, 0.05, cx, y0 + h + 1.1, cz + sd * 0.5);
      p.box(m.c(SAFETY), span, 0.04, 0.04, cx, y0 + h + 0.6, cz + sd * 0.5);
      const posts = Math.max(2, Math.min(7, Math.round(span / 2.5)));
      for (let q = 0; q <= posts; q++) p.box(m.c(SAFETY), 0.05, 1.05, 0.05, cx - span / 2 + (q / posts) * span, y0 + h + 0.58, cz + sd * 0.5);
    }
    for (const sd of [-1, 1]) p.box(m.c(STEEL), 0.06, h + 1.1, 0.06, cx - ro - 0.35, y0 + (h + 1.1) / 2, cz + sd * 0.28);
    const rungs = Math.max(3, Math.min(14, Math.round(h / 0.45)));
    for (let q = 1; q <= rungs; q++) p.box(m.c(STEEL), 0.04, 0.04, 0.56, cx - ro - 0.35, y0 + (q / (rungs + 1)) * h, cz);
    // The fill pipe from the main, up and over the rim.
    p.cylZ(pipe, 0.16, ro * 0.45 + 1, cx + ro * 0.5, y0 + 0.35, cz + ro + 0.3);
    p.cyl(pipe, 0.16, 0.16, h + 0.3, cx + ro * 0.5, y0 + (h + 0.3) / 2, cz + ro * 0.88);
  }
  // One fill main along the front of each row.
  for (let q = 0; q < rows; q++) {
    const cz = (q - (rows - 1) / 2) * pitch + ro + 0.9;
    const len = cols * pitch;
    const main = new THREE.CylinderGeometry(0.22, 0.22, len, 12);
    main.rotateZ(Math.PI / 2);
    p.geo(pipe, main, 0, y0 + 0.35, cz);
  }
};

/**
 * The lined lagoon in one piece: a bund of the site's soil round a flat liner of exactly the liner area, laid in `n` strips with
 * the welded seam between each pair, the last roll still on it, and sandbags holding the edge.
 */
const siteLagoon: Shape = (p, { h }, m, s) => {
  const l = s.l ?? 10;
  const wd = s.wd ?? 10;
  const n = Math.max(1, Math.round(s.n ?? 1));
  const y0 = -h / 2;
  const base = s.bund ?? 3;
  const soil = m.c(`proc:spoil_${SOILS[Math.max(0, Math.min(2, Math.round(s.soil ?? 0)))]}`);
  const liner = m.c(s.thin ? "proc:liner_thin" : "proc:liner");
  const off = base / 2 + 0.4;
  p.geo(soil, bundGeometry(base, 0.8, h, l + 2 * off + base), -0, y0, -(wd / 2 + off), Math.PI / 2);
  p.geo(soil, bundGeometry(base, 0.8, h, l + 2 * off + base), 0, y0, wd / 2 + off, Math.PI / 2);
  p.geo(soil, bundGeometry(base, 0.8, h, wd + 2 * off - base), -(l / 2 + off), y0, 0);
  p.geo(soil, bundGeometry(base, 0.8, h, wd + 2 * off - base), l / 2 + off, y0, 0);
  const sw = wd / n;
  for (let i = 0; i < n; i++) {
    const z = -wd / 2 + (i + 0.5) * sw;
    // Each strip laps a little over the one before it: alternate strips sit a few centimetres higher.
    p.mbox(liner, l, 0.05, sw, 0, y0 + 0.03 + (i % 2) * 0.025, z);
    if (i > 0) p.box(m.c("#7d8892"), l, 0.02, Math.min(0.3, sw * 0.08), 0, y0 + 0.09, -wd / 2 + i * sw);
  }
  // The roll being laid, at the end of the last strip, and sandbags along the two long edges.
  p.cylZ(m.c("#14161a"), 0.42, sw * 0.96, l / 2 - 1.2, y0 + 0.5, wd / 2 - sw / 2);
  p.cylZ(m.c("#8a8f95"), 0.1, sw * 1.02, l / 2 - 1.2, y0 + 0.5, wd / 2 - sw / 2);
  const bags = Math.max(2, Math.min(40, Math.round(l / 5)));
  for (let q = 0; q <= bags; q++) for (const sd of [-1, 1]) p.sphere(m.c("#cfc4a8"), 1, -l / 2 + (q / bags) * l, y0 + 0.14, sd * (wd / 2 - 0.25), 0.35, 0.12, 0.22);
};

/** Starter bars standing out of a pour, and a line of formwork along one face: it reads as reinforced concrete under construction. */
const siteRebar: Shape = (p, { w, h, t }, m) => {
  const y0 = -h / 2;
  const nx = Math.max(2, Math.min(16, Math.round(w / 1.5)));
  const nz = Math.max(2, Math.min(12, Math.round(t / 1.5)));
  for (let i = 0; i <= nx; i++) for (let j = 0; j <= nz; j++) {
    if (i > 0 && i < nx && j > 0 && j < nz) continue;
    p.cyl(m.body, 0.035, 0.035, h, -w / 2 + 0.25 + (i / nx) * (w - 0.5), 0, -t / 2 + 0.25 + (j / nz) * (t - 0.5));
  }
  for (const s of [-1, 1]) { p.box(m.body, w - 0.5, 0.03, 0.03, 0, y0 + h * 0.6, s * (t / 2 - 0.25)); p.box(m.body, 0.03, 0.03, t - 0.5, s * (w / 2 - 0.25), y0 + h * 0.6, 0); }
};

/** A roll of sheet (membrane, geotextile) lying along z. */
const siteRoll: Shape = (p, { h, t }, m) => {
  p.cylZ(m.body, h / 2, t, 0, 0, 0);
  p.cylZ(m.c("#8a6a44"), h * 0.16, t * 1.02, 0, 0, 0);
};

export const SITE_SHAPES: Readonly<Record<string, Shape>> = {
  site_heap: siteHeap, site_excavator: siteExcavator, site_breaker: siteBreaker, site_truck: siteTruck, site_person: sitePerson,
  site_sign: siteSign, site_barrier: siteBarrier, site_fence: siteFence, site_cabin: siteCabin, site_roller: siteRoller,
  site_tanks: siteTanks, site_lagoon: siteLagoon, site_rebar: siteRebar, site_roll: siteRoll,
};
