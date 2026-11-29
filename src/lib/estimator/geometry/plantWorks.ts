// The works of a treatment-plant civil package drawn beside the earthworks pit (earthworks.ts places them): the soil-replacement
// layer, the HDPE liner with its roll strips, the tanks under water test, then concrete, waterproofing and geotextile.
// Each is recognised by the input keys it needs and left out when they are missing. Pure; it prices nothing.
//
// Honesty: areas, depths, volumes and counts are the inputs' own. A plan area is drawn as a rectangle of exactly that area in an
// assumed 3:2 shape; a tank holds exactly the test water in an assumed height. No side length or tank size is ever labelled.

import type { Piece, SceneLabel } from "./types";
import { fig } from "./earthworks";
import type { EarthGroup } from "./earthworks";

const MAX_AREA = 1_000_000;
const MAX_TANKS_DRAWN = 40;
const MAX_STRIPS = 80;

const num = (v: unknown, max: number): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.min(v, max) : 0);
const str = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
const has = (values: Readonly<Record<string, unknown>>, ...keys: string[]): boolean => keys.every((k) => k in values);

type Draft = Omit<Piece, "id">;
const plan = (area: number): { l: number; w: number } => { const l = Math.sqrt(area * 1.5); return { l, w: area / l }; };
const slab = (code: string, x: number, z: number, w: number, h: number, t: number, colour: string, y0 = 0, lines?: string[]): Draft => ({
  code, kind: "box", step: 1, floor: 0, pos: [x, y0 + h / 2, z], dims: { w: Math.max(0.01, w), h: Math.max(0.01, h), t: Math.max(0.01, t) },
  vol: w * h * t, area: w * t, colour, ...(lines ? { lines } : {}),
});

export type PlantRates = { rollWidthM?: number };

/** True when the inputs carry at least one of the plant works this file draws. */
export function hasPlantWorks(inputKeys: readonly string[]): boolean {
  const k = new Set(inputKeys);
  return (k.has("repl_area_m2") && k.has("repl_depth_m")) || k.has("hdpe_area_m2") || (k.has("tanks_n") && k.has("test_m3"));
}

export function plantWorks(values: Readonly<Record<string, unknown>>, rates: PlantRates = {}): EarthGroup[] {
  const out: EarthGroup[] = [];

  // Soil replacement: a layer of exactly area x depth, in the colour of the chosen fill.
  if (has(values, "repl_area_m2", "repl_depth_m")) {
    const area = num(values.repl_area_m2, MAX_AREA);
    const depth = num(values.repl_depth_m, 50);
    if (area > 0 && depth > 0) {
      const { l, w } = plan(area);
      const crushed = /crush|rock/i.test(str(values.repl_fill));
      const labels: SceneLabel[] = [
        { text: `Soil replacement ${fig(area)} m² × ${fig(depth)} m = ${fig(area * depth)} m³`, at: [0, depth + 1.2, 0], step: 1 },
      ];
      if ("repl_fill" in values) labels.push({ text: crushed ? "Crushed rock base" : "Selected granular fill", at: [0, depth + 0.3, w / 2], step: 1, quiet: true });
      out.push({
        key: "soil_replacement", label: "Soil replacement", inputs: ["repl_area_m2", "repl_depth_m", "repl_fill"],
        pieces: [slab("SR", 0, 0, l, depth, w, crushed ? "#8d9499" : "#d79b3a", 0, ["pdig", "rfs", "rfc", "rcp"])],
        labels, width: l, depth: w,
      });
    }
  }

  // HDPE liner: exactly the liner area, laid in strips as wide as a roll, with the seam between each pair of rolls.
  if (has(values, "hdpe_area_m2")) {
    const area = num(values.hdpe_area_m2, MAX_AREA);
    if (area > 0) {
      const { l, w } = plan(area);
      const roll = rates.rollWidthM && rates.rollWidthM > 0 ? rates.rollWidthM : 0;
      const thick = /15|1\.5/.test(str(values.hdpe_thk));
      const sheet = thick ? "#3a3f45" : "#17191c";
      const pieces: Draft[] = [];
      const n = roll > 0 ? Math.min(MAX_STRIPS, Math.max(1, Math.ceil(w / roll))) : 1;
      const sw = w / n;
      for (let i = 0; i < n; i++) {
        const z = -w / 2 + (i + 0.5) * sw;
        pieces.push(slab("HD", 0, z, l, 0.12, sw - (n > 1 ? 0.25 : 0), sheet, 0, ["lin", "dep"]));
        if (i > 0) pieces.push(slab("HD", 0, -w / 2 + i * sw, l, 0.16, 0.25, "#f2c94c", 0, ["seam", "stl"]));
      }
      const mm = str(values.hdpe_thk).replace(/^t(\d)(\d)$/, "$1.$2");
      const labels: SceneLabel[] = [
        { text: `HDPE liner ${fig(area)} m²${mm ? ` · ${/^\d/.test(mm) ? `${mm} mm` : mm}` : ""}`, at: [0, 1.6, 0], step: 1 },
      ];
      const notes: string[] = [];
      if (roll > 0) notes.push(`rolls ${fig(roll)} m wide, seams ${fig(area / roll)} m`);
      const waste = num(values.hdpe_waste_pct, 100);
      if (waste > 0) notes.push(`+${fig(waste)}% wastage`);
      const detail = num(values.hdpe_detail_m, MAX_AREA);
      if (detail > 0) notes.push(`details ${fig(detail)} m`);
      if (notes.length) labels.push({ text: notes.join(" · "), at: [0, 0.5, w / 2], step: 1, quiet: true });
      out.push({ key: "hdpe", label: "HDPE liner", inputs: ["hdpe_area_m2", "hdpe_thk", "hdpe_waste_pct", "hdpe_detail_m"], pieces, labels, width: l, depth: w });
    }
  }

  // Tanks under test: one round tank per tank to test (the first forty are drawn), each holding exactly the test water.
  if (has(values, "tanks_n", "test_m3")) {
    const count = Math.floor(num(values.tanks_n, 100000));
    const water = num(values.test_m3, MAX_AREA);
    if (count > 0 && water > 0) {
      const h = Math.max(1.5, Math.min(9, Math.cbrt(water) * 0.55));
      const r = Math.sqrt(water / (Math.PI * h));
      const shown = Math.min(count, MAX_TANKS_DRAWN);
      const cols = Math.ceil(Math.sqrt(shown * 1.5));
      const rows = Math.ceil(shown / cols);
      const pitch = 2 * r + Math.max(2, r * 0.5);
      const pieces: Draft[] = [];
      for (let i = 0; i < shown; i++) {
        const cx = ((i % cols) - (cols - 1) / 2) * pitch;
        const cz = (Math.floor(i / cols) - (rows - 1) / 2) * pitch;
        pieces.push({ code: "TK", kind: "equip", item: "site_tank", step: 1, floor: 0, pos: [cx, h / 2, cz], dims: { w: 2 * r, h, t: 2 * r }, vol: water, area: 0, colour: "#b9c0c7", lines: ["tw", "tl"] });
      }
      const days = num(values.test_hold_days, 1000);
      const labels: SceneLabel[] = [
        { text: `${fig(count)} tank${count === 1 ? "" : "s"} · ${fig(water)} m³ test water each`, at: [0, h + 1.5, 0], step: 1 },
      ];
      const note = [days > 0 ? `hold ${fig(days)} day${days === 1 ? "" : "s"}` : "", count > shown ? `${shown} drawn` : ""].filter(Boolean).join(" · ");
      if (note) labels.push({ text: note, at: [0, 0.5, (rows * pitch) / 2], step: 1, quiet: true });
      out.push({ key: "testing", label: "Tank testing", inputs: ["tanks_n", "test_m3", "test_hold_days"], pieces, labels, width: cols * pitch, depth: rows * pitch });
    }
  }

  // The rest of the package, each as its own simple shape with its figure.
  const concrete = has(values, "concrete_m3") ? num(values.concrete_m3, 10_000_000) : 0;
  if (concrete > 0) {
    const k = Math.cbrt(concrete / 3);
    const grade = str(values.concrete_grade).toUpperCase();
    out.push({
      key: "concrete", label: "Concrete structures", inputs: ["concrete_m3", "concrete_grade", "pumped", "rebar_kg_m3", "formwork_m2_per_m3"],
      pieces: [slab("WW", 0, 0, 2 * k, k, 1.5 * k, "#a9adb1", 0, ["conc", "plc", "pmp", "rbr", "fwm"])],
      labels: [{ text: `Concrete ${fig(concrete)} m³${grade ? ` · ${grade}` : ""}`, at: [0, k + 1.2, 0], step: 1 }], width: 2 * k, depth: 1.5 * k,
    });
  }
  const sheets: { key: string; label: string; input: string; colour: string; others: string[]; lines: string[] }[] = [
    { key: "waterproofing", label: "Waterproofing", input: "wp_area_m2", colour: "#34506b", others: ["wp_system", "wp_protect"], lines: ["wpm", "wpl"] },
    { key: "geotextile", label: "Geotextile", input: "gt_area_m2", colour: "#eceae4", others: ["gt_overlap_pct"], lines: ["gtm", "gtl"] },
  ];
  for (const sh of sheets) {
    const area = has(values, sh.input) ? num(values[sh.input], MAX_AREA) : 0;
    if (area <= 0) continue;
    const { l, w } = plan(area);
    out.push({
      key: sh.key, label: sh.label, inputs: [sh.input, ...sh.others], pieces: [slab("WW", 0, 0, l, 0.1, w, sh.colour, 0, sh.lines)],
      labels: [{ text: `${sh.label} ${fig(area)} m²`, at: [0, 1.4, 0], step: 1 }], width: l, depth: w,
    });
  }
  return out;
}
