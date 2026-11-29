// The works of a treatment-plant civil package drawn beside the earthworks pit (earthworks.ts places them): the soil-replacement
// layer, the HDPE liner in its lagoon, the tanks under water test, then concrete, waterproofing and geotextile.
// Each is recognised by the input keys it needs and left out when they are missing. Pure; it prices nothing.
//
// Honesty: areas, depths, volumes and counts are the inputs' own. A plan area is drawn as a rectangle of exactly that area in an
// assumed 3:2 shape; a tank holds exactly the test water in an assumed depth. No side length or tank size is ever labelled. The
// bund round the liner, the roller, the walkways and the starter bars are dressing: they stand for no quantity.

import type { Piece, SceneLabel } from "./types";
import { fig } from "./earthworks";
import type { EarthGroup } from "./earthworks";

const MAX_AREA = 1_000_000;
export const MAX_TANKS_DRAWN = 40;
const MAX_STRIPS = 80;
const BUND_M = 3;
const FREEBOARD_M = 0.5;
const TANK_FLOOR_M = 0.3;

const num = (v: unknown, max: number): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.min(v, max) : 0);
const str = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
const has = (values: Readonly<Record<string, unknown>>, ...keys: string[]): boolean => keys.every((k) => k in values);

type Draft = Omit<Piece, "id">;
const plan = (area: number): { l: number; w: number } => { const l = Math.sqrt(area * 1.5); return { l, w: area / l }; };
const slab = (code: string, x: number, z: number, w: number, h: number, t: number, colour: string, y0 = 0, lines?: string[]): Draft => ({
  code, kind: "box", step: 1, floor: 0, pos: [x, y0 + h / 2, z], dims: { w: Math.max(0.01, w), h: Math.max(0.01, h), t: Math.max(0.01, t) },
  vol: w * h * t, area: w * t, colour, ...(lines ? { lines } : {}),
});
const thing = (code: string, item: string, x: number, z: number, w: number, h: number, t: number, colour: string, extra: Partial<Piece> = {}): Draft => ({
  code, kind: "equip", item, step: 1, floor: 0, pos: [x, h / 2, z], dims: { w, h, t }, vol: 0, area: 0, colour, ...extra,
});

export type PlantRates = {
  rollWidthM?: number;
  /** The site's soil, 0 sand, 1 clay, 2 rock: the bund round the liner is made of it. */
  soil?: number;
};

/** True when the inputs carry at least one of the plant works this file draws. */
export function hasPlantWorks(inputKeys: readonly string[]): boolean {
  const k = new Set(inputKeys);
  return (k.has("repl_area_m2") && k.has("repl_depth_m")) || k.has("hdpe_area_m2") || (k.has("tanks_n") && k.has("test_m3"));
}

/** How the tanks under test are laid out: how many are drawn, in how many columns and rows, their inner radius and water depth. */
export function tankLayout(count: number, water: number): { shown: number; cols: number; rows: number; r: number; waterH: number; pitch: number } {
  const waterH = Math.max(1.5, Math.min(9, Math.cbrt(water) * 0.55));
  const r = Math.sqrt(water / (Math.PI * waterH));
  const shown = Math.min(count, MAX_TANKS_DRAWN);
  const cols = Math.ceil(Math.sqrt(shown * 1.5));
  return { shown, cols, rows: Math.ceil(shown / cols), r, waterH, pitch: 2 * r + Math.max(3.2, r * 0.6) };
}

/** How the liner is laid: its plan and the number of roll strips across it (one sheet when the roll width is not known). */
export function linerLayout(area: number, roll: number): { l: number; w: number; strips: number } {
  const { l, w } = plan(area);
  return { l, w, strips: roll > 0 ? Math.min(MAX_STRIPS, Math.max(1, Math.ceil(w / roll))) : 1 };
}

export function plantWorks(values: Readonly<Record<string, unknown>>, rates: PlantRates = {}): EarthGroup[] {
  const out: EarthGroup[] = [];

  // Soil replacement: a layer of exactly area x depth in the colour of the chosen fill, cut away on the formation it stands on,
  // with a roller on it for scale.
  if (has(values, "repl_area_m2", "repl_depth_m")) {
    const area = num(values.repl_area_m2, MAX_AREA);
    const depth = num(values.repl_depth_m, 50);
    if (area > 0 && depth > 0) {
      const { l, w } = plan(area);
      const crushed = /crush|rock/i.test(str(values.repl_fill));
      const labels: SceneLabel[] = [
        { text: `Soil replacement ${fig(area)} m² × ${fig(depth)} m = ${fig(area * depth)} m³`, at: [0, depth + 3.6, 0], step: 1 },
      ];
      if ("repl_fill" in values) labels.push({ text: crushed ? "Crushed rock base" : "Selected granular fill", at: [0, depth + 0.4, w / 2], step: 1, quiet: true });
      const pieces: Draft[] = [
        slab("SR", 0, 0, l + 2, 0.12, w + 2, "#3f3a33", 0),
        slab("SR", 0, 0, l, depth, w, crushed ? "proc:crushed" : "proc:granular", 0.12, ["pdig", "rfs", "rfc", "rcp"]),
      ];
      if (l > 9 && w > 5) pieces.push(thing("SR", "site_roller", Math.min(l / 2 - 4, l * 0.2), Math.min(w / 2 - 2.5, w * 0.15), 5.6, 3, 2.3, "#f2b705", { pos: [Math.min(l / 2 - 4, l * 0.2), depth + 0.12 + 1.5, Math.min(w / 2 - 2.5, w * 0.15)], rot: 0.5, lines: ["rcp"] }));
      out.push({ key: "soil_replacement", label: "Soil replacement", inputs: ["repl_area_m2", "repl_depth_m", "repl_fill"], pieces, labels, width: l + 2, depth: w + 2 });
    }
  }

  // HDPE liner: exactly the liner area, flat in its bund, in strips as wide as a roll with the welded seam between each pair.
  if (has(values, "hdpe_area_m2")) {
    const area = num(values.hdpe_area_m2, MAX_AREA);
    if (area > 0) {
      const roll = rates.rollWidthM && rates.rollWidthM > 0 ? rates.rollWidthM : 0;
      const { l, w, strips } = linerLayout(area, roll);
      const thin = /15|1\.5/.test(str(values.hdpe_thk));
      const outer = 2 * (BUND_M + 0.4);
      const mm = str(values.hdpe_thk).replace(/^t(\d)(\d)$/, "$1.$2");
      const labels: SceneLabel[] = [
        { text: `HDPE liner ${fig(area)} m²${mm ? ` · ${/^\d/.test(mm) ? `${mm} mm` : mm}` : ""}`, at: [0, 2.4, 0], step: 1 },
      ];
      const notes: string[] = [];
      if (roll > 0) notes.push(`rolls ${fig(roll)} m wide, seams ${fig(area / roll)} m`);
      const waste = num(values.hdpe_waste_pct, 100);
      if (waste > 0) notes.push(`+${fig(waste)}% wastage`);
      const detail = num(values.hdpe_detail_m, MAX_AREA);
      if (detail > 0) notes.push(`details ${fig(detail)} m`);
      if (notes.length) labels.push({ text: notes.join(" · "), at: [0, 1.6, w / 2 + BUND_M], step: 1, quiet: true });
      out.push({
        key: "hdpe", label: "HDPE liner", inputs: ["hdpe_area_m2", "hdpe_thk", "hdpe_waste_pct", "hdpe_detail_m"],
        pieces: [thing("HD", "site_lagoon", 0, 0, l + outer, 1.2, w + outer, "#1b1e22", {
          area, lines: ["lin", "dep", "seam", "stl", "ext"], spec: { l, wd: w, n: strips, thin: thin ? 1 : 0, soil: rates.soil ?? 0, bund: BUND_M },
        })],
        labels, width: l + outer + BUND_M, depth: w + outer + BUND_M,
      });
    }
  }

  // Tanks under test: one round tank per tank to test (the first forty are drawn), each holding exactly the test water.
  if (has(values, "tanks_n", "test_m3")) {
    const count = Math.floor(num(values.tanks_n, 100000));
    const water = num(values.test_m3, MAX_AREA);
    if (count > 0 && water > 0) {
      const t = tankLayout(count, water);
      const wallH = TANK_FLOOR_M + t.waterH + FREEBOARD_M;
      const days = num(values.test_hold_days, 1000);
      const labels: SceneLabel[] = [
        { text: `${fig(count)} tank${count === 1 ? "" : "s"} · ${fig(water)} m³ test water each`, at: [0, wallH + 3, 0], step: 1 },
      ];
      const note = [days > 0 ? `hold ${fig(days)} day${days === 1 ? "" : "s"}` : "", count > t.shown ? `${t.shown} drawn` : ""].filter(Boolean).join(" · ");
      if (note) labels.push({ text: note, at: [0, 0.6, (t.rows * t.pitch) / 2 + 1], step: 1, quiet: true });
      out.push({
        key: "testing", label: "Tank testing", inputs: ["tanks_n", "test_m3", "test_hold_days"],
        pieces: [thing("TK", "site_tanks", 0, 0, t.cols * t.pitch, wallH, t.rows * t.pitch, "proc:concrete", {
          vol: water * t.shown, lines: ["tw", "tl"], spec: { n: t.shown, cols: t.cols, r: t.r, pitch: t.pitch, water_h: t.waterH },
        })],
        labels, width: t.cols * t.pitch + 2, depth: t.rows * t.pitch + 3,
      });
    }
  }

  // The rest of the package, each as its own simple shape with its figure.
  const concrete = has(values, "concrete_m3") ? num(values.concrete_m3, 10_000_000) : 0;
  if (concrete > 0) {
    const k = Math.cbrt(concrete / 3);
    const grade = str(values.concrete_grade).toUpperCase();
    const pieces: Draft[] = [slab("WW", 0, 0, 2 * k, k, 1.5 * k, "proc:concrete", 0, ["conc", "plc", "pmp", "rbr", "fwm"])];
    if (k > 1.5) pieces.push(thing("WW", "site_rebar", 0, 0, 2 * k, 1, 1.5 * k, "#8a4b2a", { pos: [0, k + 0.5, 0], lines: ["rbr", "rbl"] }));
    out.push({
      key: "concrete", label: "Concrete structures", inputs: ["concrete_m3", "concrete_grade", "pumped", "rebar_kg_m3", "formwork_m2_per_m3"],
      pieces, labels: [{ text: `Concrete ${fig(concrete)} m³${grade ? ` · ${grade}` : ""}`, at: [0, k + 2.6, 0], step: 1 }], width: 2 * k, depth: 1.5 * k,
    });
  }
  const sheets: { key: string; label: string; input: string; colour: string; roll: string; others: string[]; lines: string[] }[] = [
    { key: "waterproofing", label: "Waterproofing", input: "wp_area_m2", colour: "proc:membrane", roll: "#22272c", others: ["wp_system", "wp_protect"], lines: ["wpm", "wpl"] },
    { key: "geotextile", label: "Geotextile", input: "gt_area_m2", colour: "proc:geotextile", roll: "#f1eee6", others: ["gt_overlap_pct"], lines: ["gtm", "gtl"] },
  ];
  for (const sh of sheets) {
    const area = has(values, sh.input) ? num(values[sh.input], MAX_AREA) : 0;
    if (area <= 0) continue;
    const { l, w } = plan(area);
    const pieces: Draft[] = [slab("WW", 0, 0, l, 0.08, w, sh.colour, 0, sh.lines)];
    if (w > 6) pieces.push(thing("WW", "site_roll", l / 2 - 1, 0, 0.7, 0.7, Math.min(4, w * 0.5), sh.roll, { pos: [l / 2 - 1, 0.43, 0] }));
    out.push({
      key: sh.key, label: sh.label, inputs: [sh.input, ...sh.others], pieces,
      labels: [{ text: `${sh.label} ${fig(area)} m²`, at: [0, 1.8, 0], step: 1 }], width: l, depth: w,
    });
  }
  return out;
}
