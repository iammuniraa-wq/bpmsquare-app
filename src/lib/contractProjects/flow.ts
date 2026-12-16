import type { TenantConfig } from "@/lib/constants";

// The project after the award, on one short path (config.contract_project_flow = "drawings"; design: docs/design/pcbs-project-flow-mockup.html).
// PURE: the switch, the three stages, and what is sold, drawn and left per BOQ line. Quantities only, never prices. A size or a piece count that
// was not read is never guessed: that drawing is counted as "size not known" beside the total, not inside it.

export const isDrawingsFlow = (config: Pick<TenantConfig, "contract_project_flow"> | null | undefined): boolean => config?.contract_project_flow === "drawings";

/** The tabs of the project record on this path, in order (ids of the project page). Details and Activity close the row. */
export const FLOW_TABS = ["boq", "drawings", "requirements", "production", "related", "overview", "activity"] as const;

export const FLOW_STAGES = ["Engineering", "Sent to D365", "Closed"] as const;
export function flowStage(p: { closed: boolean; requirementSent: boolean }): { labels: string[]; current: number; allDone: boolean } {
  return { labels: [...FLOW_STAGES], current: p.closed ? 2 : p.requirementSent ? 1 : 0, allDone: p.closed };
}

/** The stage as one word, for a list and for the Related tab: the same word the project's own page shows. */
export const flowStageLabel = (p: { closed: boolean; requirementSent: boolean }): (typeof FLOW_STAGES)[number] => FLOW_STAGES[flowStage(p).current];

// ── BOQ: sold, drawn, left ───────────────────────────────────────────────────────────────────────────────────────

export type BoqMeasure = "area" | "volume" | "weight" | "pieces";

/** What a line's unit measures, from the words a quote uses; null when a drawing's size cannot be compared with it (a metre, a lot, a day). */
export function measureOf(uom: string | null | undefined): { measure: BoqMeasure; toUnit: number } | null {
  const u = (uom ?? "").trim().toLowerCase().replace(/²/g, "2").replace(/³/g, "3").replace(/[.\s]/g, "");
  if (["m2", "sqm", "sqmt", "sqmtr"].includes(u)) return { measure: "area", toUnit: 1 };
  if (["m3", "cum", "cbm"].includes(u)) return { measure: "volume", toUnit: 1 };
  if (["t", "ton", "tons", "tonne", "tonnes", "mt"].includes(u)) return { measure: "weight", toUnit: 1 };
  if (["kg", "kgs"].includes(u)) return { measure: "weight", toUnit: 1000 };
  if (["nos", "no", "pc", "pcs", "piece", "pieces", "ea", "each", "unit", "units"].includes(u)) return { measure: "pieces", toUnit: 1 };
  return null;
}

export type DrawingSize = { pieces: number | null; area_m2: number | null; volume_m3: number | null; weight_t: number | null };
const pos = (n: number | null | undefined): number | null => (typeof n === "number" && Number.isFinite(n) && n > 0 ? n : null);

/** One piece of the drawing in the line's own unit, or null when the unit does not fit or the size was not read. */
export function perPiece(size: DrawingSize, uom: string | null | undefined): number | null {
  const m = measureOf(uom);
  if (!m) return null;
  if (m.measure === "pieces") return 1;
  const v = pos(m.measure === "area" ? size.area_m2 : m.measure === "volume" ? size.volume_m3 : size.weight_t);
  return v === null ? null : v * m.toUnit;
}

export type LineProgress = {
  /** In the line's unit, from the drawings whose size and pieces are known. */
  drawn: number;
  left: number;
  percent: number;
  /** Drawings on the line whose pieces or size are not known, so they are not in `drawn`. */
  unknown: number;
  /** The line's unit cannot be compared with a drawing (a metre, a lot): nothing is added up. */
  otherUnit: boolean;
};

const round = (n: number) => Math.round(n * 1000) / 1000;

export function lineProgress(line: { qty: number; uom: string | null }, sizes: readonly DrawingSize[]): LineProgress {
  if (!measureOf(line.uom)) return { drawn: 0, left: line.qty, percent: 0, unknown: 0, otherUnit: true };
  let drawn = 0, unknown = 0;
  for (const s of sizes) {
    const each = perPiece(s, line.uom), pieces = pos(s.pieces);
    if (each === null || pieces === null) unknown++;
    else drawn += each * pieces;
  }
  return { drawn: round(drawn), left: round(Math.max(0, line.qty - drawn)), percent: line.qty > 0 ? Math.min(100, (drawn / line.qty) * 100) : 0, unknown, otherUnit: false };
}

/** The size of one piece in words for the drawing's header: the area, else the volume, else the weight; null when none was read. */
export function sizeText(s: DrawingSize): string | null {
  const f = (n: number) => n.toLocaleString("en", { maximumFractionDigits: 2 });
  if (pos(s.area_m2)) return `${f(s.area_m2!)} m²`;
  if (pos(s.volume_m3)) return `${f(s.volume_m3!)} m³`;
  if (pos(s.weight_t)) return `${f(s.weight_t!)} t`;
  return null;
}
