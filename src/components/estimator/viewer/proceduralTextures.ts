// Surfaces painted in code for the live site scenes (earthworks, plant): sand, clay, rock, soil strata, fills, concrete, liner.
// No image is downloaded: each is a small canvas drawn once, tiled in metres, and owned by the scene's material library, which
// frees it with everything else. The drawing is deterministic (a seeded generator), so two visits look the same.

export type ProcSpec = {
  /** Side of one tile on the ground, metres. */
  tile_m: number;
  roughness: number;
  metalness: number;
  /** Flat colour shown where a canvas cannot be made (tests, a browser without 2D canvas). */
  colour: string;
  opacity?: number;
  paint?: (c: CanvasRenderingContext2D, s: number, rnd: () => number) => void;
};

const SIZE = 256;

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fill(c: CanvasRenderingContext2D, s: number, colour: string): void {
  c.fillStyle = colour;
  c.fillRect(0, 0, s, s);
}

/** Fine grain: every pixel a little lighter or darker. It tiles by itself. */
function grain(c: CanvasRenderingContext2D, s: number, rnd: () => number, amount: number): void {
  const img = c.getImageData(0, 0, s, s);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const k = (rnd() - 0.5) * 2 * amount;
    d[i] = Math.max(0, Math.min(255, d[i] + k));
    d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + k));
    d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + k));
  }
  c.putImageData(img, 0, 0);
}

/** Draws a thing at (x, y) and again across the tile edges, so the tile repeats without a seam. */
function wrapped(s: number, x: number, y: number, r: number, draw: (x: number, y: number) => void): void {
  for (const dx of [-s, 0, s]) for (const dy of [-s, 0, s]) {
    const px = x + dx;
    const py = y + dy;
    if (px + r < 0 || px - r > s || py + r < 0 || py - r > s) continue;
    draw(px, py);
  }
}

/** Soft patches of light and shade, the size of a few metres. */
function blotches(c: CanvasRenderingContext2D, s: number, rnd: () => number, n: number, light: string, dark: string, alpha: number): void {
  for (let i = 0; i < n; i++) {
    const r = s * (0.12 + rnd() * 0.22);
    const col = rnd() < 0.5 ? light : dark;
    wrapped(s, rnd() * s, rnd() * s, r, (x, y) => {
      const g = c.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, col);
      g.addColorStop(1, "rgba(0,0,0,0)");
      c.globalAlpha = alpha;
      c.fillStyle = g;
      c.fillRect(x - r, y - r, 2 * r, 2 * r);
    });
  }
  c.globalAlpha = 1;
}

function pebbles(c: CanvasRenderingContext2D, s: number, rnd: () => number, n: number, min: number, max: number, colours: readonly string[], alpha = 1): void {
  for (let i = 0; i < n; i++) {
    const r = min + rnd() * (max - min);
    const col = colours[Math.floor(rnd() * colours.length)];
    const sq = 0.6 + rnd() * 0.4;
    const rot = rnd() * Math.PI;
    wrapped(s, rnd() * s, rnd() * s, r, (x, y) => {
      c.globalAlpha = alpha;
      c.fillStyle = col;
      c.beginPath();
      c.ellipse(x, y, r, r * sq, rot, 0, Math.PI * 2);
      c.fill();
    });
  }
  c.globalAlpha = 1;
}

/** Horizontal layers of soil for the face of a cut: bands of uneven height that repeat down the tile. */
function strata(c: CanvasRenderingContext2D, s: number, rnd: () => number, tones: readonly string[]): void {
  let y = 0;
  let i = 0;
  while (y < s) {
    const h = Math.max(6, s * (0.05 + rnd() * 0.14));
    c.fillStyle = tones[i % tones.length];
    c.fillRect(0, y, s, Math.min(h, s - y));
    y += h;
    i += 1 + Math.floor(rnd() * 2);
  }
  // Thin darker seams between some layers.
  for (let k = 0; k < 7; k++) {
    c.globalAlpha = 0.25;
    c.fillStyle = "#000000";
    c.fillRect(0, Math.floor(rnd() * s), s, 1 + Math.floor(rnd() * 2));
  }
  c.globalAlpha = 1;
}

function cracks(c: CanvasRenderingContext2D, s: number, rnd: () => number, n: number, colour: string, alpha: number): void {
  c.strokeStyle = colour;
  c.lineWidth = 1;
  c.globalAlpha = alpha;
  for (let i = 0; i < n; i++) {
    let x = rnd() * s;
    let y = rnd() * s;
    c.beginPath();
    c.moveTo(x, y);
    const steps = 4 + Math.floor(rnd() * 6);
    let a = rnd() * Math.PI * 2;
    for (let k = 0; k < steps; k++) {
      a += (rnd() - 0.5) * 1.2;
      x += Math.cos(a) * s * 0.06;
      y += Math.sin(a) * s * 0.06;
      c.lineTo(x, y);
    }
    c.stroke();
  }
  c.globalAlpha = 1;
}

const SPECS: Readonly<Record<string, ProcSpec>> = {
  sand: {
    // The open ground is seen over hundreds of metres, where any patch of light and shade in the tile shows as a repeat:
    // it carries fine grain and small stones only.
    tile_m: 9, roughness: 1, metalness: 0, colour: "#d8c08c",
    paint: (c, s, r) => { fill(c, s, "#d8c08c"); grain(c, s, r, 9); pebbles(c, s, r, 90, 0.5, 1.2, ["#bfa572", "#e9d8ae"], 0.45); },
  },
  clay: {
    tile_m: 9, roughness: 1, metalness: 0, colour: "#a8623c",
    paint: (c, s, r) => { fill(c, s, "#a8623c"); grain(c, s, r, 9); pebbles(c, s, r, 80, 0.5, 1.3, ["#93502e", "#bd7850"], 0.45); cracks(c, s, r, 10, "#6f3a20", 0.2); },
  },
  rock: {
    tile_m: 9, roughness: 0.95, metalness: 0, colour: "#8a8d90",
    paint: (c, s, r) => { fill(c, s, "#8a8d90"); grain(c, s, r, 10); pebbles(c, s, r, 70, 0.6, 1.6, ["#767a7e", "#a2a5a8"], 0.45); cracks(c, s, r, 18, "#565a5e", 0.3); },
  },
  strata_sand: {
    tile_m: 5, roughness: 1, metalness: 0, colour: "#c3a76a",
    paint: (c, s, r) => { strata(c, s, r, ["#cdb277", "#b99b5f", "#d6bf88", "#a98a52", "#c4a669"]); grain(c, s, r, 12); },
  },
  strata_clay: {
    tile_m: 5, roughness: 1, metalness: 0, colour: "#7f4426",
    paint: (c, s, r) => { strata(c, s, r, ["#8f4f2c", "#753b20", "#a05e38", "#693319", "#864828"]); grain(c, s, r, 12); },
  },
  strata_rock: {
    tile_m: 5, roughness: 0.95, metalness: 0, colour: "#5f6368",
    paint: (c, s, r) => { strata(c, s, r, ["#6c7075", "#54585d", "#7a7e83", "#4a4e52", "#63676c"]); grain(c, s, r, 14); cracks(c, s, r, 26, "#2c2f32", 0.6); },
  },
  spoil_sand: {
    tile_m: 6, roughness: 1, metalness: 0, colour: "#cfb47a",
    paint: (c, s, r) => { fill(c, s, "#c9ad72"); blotches(c, s, r, 14, "#e2cc98", "#a48a56", 0.4); pebbles(c, s, r, 160, 1, 3.5, ["#b3975f", "#dcc590", "#9c8250"], 0.75); grain(c, s, r, 14); },
  },
  spoil_clay: {
    tile_m: 6, roughness: 1, metalness: 0, colour: "#8e4f2e",
    paint: (c, s, r) => { fill(c, s, "#8e4f2e"); blotches(c, s, r, 14, "#aa6a44", "#63321a", 0.4); pebbles(c, s, r, 150, 1.5, 5, ["#9c5a36", "#6f3a20", "#b17149"], 0.8); grain(c, s, r, 12); },
  },
  spoil_rock: {
    tile_m: 6, roughness: 0.95, metalness: 0, colour: "#70747a",
    paint: (c, s, r) => { fill(c, s, "#63676c"); pebbles(c, s, r, 220, 3, 9, ["#878b90", "#54585d", "#9a9ea2", "#6d7176"], 0.95); grain(c, s, r, 12); },
  },
  backfill: {
    tile_m: 6, roughness: 1, metalness: 0, colour: "#8b7350",
    paint: (c, s, r) => { fill(c, s, "#8b7350"); grain(c, s, r, 11); pebbles(c, s, r, 60, 0.6, 1.4, ["#77613f", "#a38a62"], 0.4); for (let y = 6; y < s; y += 16) { c.globalAlpha = 0.16; c.fillStyle = "#3d2f1c"; c.fillRect(0, y, s, 2); } c.globalAlpha = 1; },
  },
  granular: {
    tile_m: 5, roughness: 1, metalness: 0, colour: "#d6a04a",
    paint: (c, s, r) => { fill(c, s, "#d09a45"); blotches(c, s, r, 12, "#e8bd70", "#a8782e", 0.35); pebbles(c, s, r, 260, 1, 3, ["#e6c07a", "#b98533", "#f0d59c", "#c08c3a"], 0.85); grain(c, s, r, 10); },
  },
  crushed: {
    tile_m: 5, roughness: 1, metalness: 0, colour: "#8d9499",
    paint: (c, s, r) => { fill(c, s, "#80868b"); pebbles(c, s, r, 300, 2, 6, ["#9ea4a9", "#6a7075", "#b4b9bd", "#565b60"], 0.95); grain(c, s, r, 10); },
  },
  concrete: {
    tile_m: 2.4, roughness: 0.9, metalness: 0, colour: "#b9bcbe",
    paint: (c, s, r) => {
      fill(c, s, "#bdbfc1"); blotches(c, s, r, 6, "#c9cbcc", "#aeb1b3", 0.12); grain(c, s, r, 6);
      // The joints of the formwork panels and their tie holes: one panel per tile.
      c.globalAlpha = 0.22; c.fillStyle = "#6f7275"; c.fillRect(0, 0, s, 2); c.fillRect(0, 0, 2, s);
      c.globalAlpha = 0.3; for (const [x, y] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) { c.beginPath(); c.arc(x * s, y * s, 3, 0, Math.PI * 2); c.fill(); }
      c.globalAlpha = 1;
    },
  },
  road: {
    tile_m: 6, roughness: 0.95, metalness: 0, colour: "#8f8a80",
    paint: (c, s, r) => { fill(c, s, "#958f84"); blotches(c, s, r, 10, "#aaa498", "#77726a", 0.3); pebbles(c, s, r, 200, 1, 2.5, ["#b0aa9e", "#6f6a62"], 0.7); grain(c, s, r, 12); },
  },
  liner: {
    tile_m: 4, roughness: 0.62, metalness: 0, colour: "#1b1e22",
    paint: (c, s, r) => { fill(c, s, "#1b1e22"); for (let i = 0; i < 40; i++) { c.globalAlpha = 0.05 + r() * 0.08; c.fillStyle = r() < 0.6 ? "#4b525a" : "#000000"; c.fillRect(0, Math.floor(r() * s), s, 1 + Math.floor(r() * 3)); } c.globalAlpha = 1; grain(c, s, r, 5); },
  },
  liner_thin: {
    tile_m: 4, roughness: 0.66, metalness: 0, colour: "#3c4248",
    paint: (c, s, r) => { fill(c, s, "#3c4248"); for (let i = 0; i < 40; i++) { c.globalAlpha = 0.05 + r() * 0.08; c.fillStyle = r() < 0.6 ? "#737b84" : "#14171a"; c.fillRect(0, Math.floor(r() * s), s, 1 + Math.floor(r() * 3)); } c.globalAlpha = 1; grain(c, s, r, 5); },
  },
  membrane: {
    tile_m: 3, roughness: 0.7, metalness: 0, colour: "#2c3238",
    paint: (c, s, r) => { fill(c, s, "#2c3238"); c.globalAlpha = 0.5; c.fillStyle = "#181b1f"; c.fillRect(0, 0, s, 3); c.globalAlpha = 1; grain(c, s, r, 7); },
  },
  geotextile: {
    tile_m: 1.5, roughness: 1, metalness: 0, colour: "#e9e6de",
    paint: (c, s, r) => { fill(c, s, "#ebe8e0"); c.globalAlpha = 0.1; c.fillStyle = "#8a8578"; for (let i = 0; i < s; i += 4) { c.fillRect(i, 0, 1, s); c.fillRect(0, i, s, 1); } c.globalAlpha = 1; grain(c, s, r, 7); },
  },
  water: { tile_m: 1, roughness: 0.06, metalness: 0, colour: "#2d7fae", opacity: 0.86 },
  fence_mesh: { tile_m: 1, roughness: 0.6, metalness: 0.4, colour: "#aeb6bd", opacity: 0.22 },
};

export const PROC_PREFIX = "proc:";
export const isProc = (value: string): boolean => value.startsWith(PROC_PREFIX);
export const procSpec = (value: string): ProcSpec | null => {
  const key = value.slice(PROC_PREFIX.length);
  return isProc(value) && Object.prototype.hasOwnProperty.call(SPECS, key) ? SPECS[key] : null;
};
export const PROC_KEYS: readonly string[] = Object.keys(SPECS);

/** The painted tile for a surface, or null when it has none (water) or a canvas cannot be made. */
export function paintTile(value: string): HTMLCanvasElement | null {
  const spec = procSpec(value);
  if (!spec?.paint || typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  const c = canvas.getContext("2d", { willReadFrequently: true });
  if (!c) return null;
  let seed = 7;
  for (let i = 0; i < value.length; i++) seed = (seed * 31 + value.charCodeAt(i)) >>> 0;
  spec.paint(c, SIZE, rng(seed));
  return canvas;
}
