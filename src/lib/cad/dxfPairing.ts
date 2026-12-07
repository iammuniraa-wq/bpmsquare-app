import type { ExtractItem } from "./types";
import type { Evidence } from "./sheetTypes";

// A DXF keeps a title block and a specification table as loose texts: the label "JOB NO." is one entity and its value "06-2025" another one
// beside or under it. This module turns the text rows of an extraction into positioned texts and pairs a label with its value by where they
// sit. Positions are in the drawing's own units (millimetres on a plotted sheet), tolerances scale with the label's own height, so the same
// rules hold for any unit. Pure.

export type Tx = { text: string; x: number; y: number; h: number; layout: string; layer: string; handle?: string };

const DEFAULT_HEIGHT = 2.5;

/** The sheet and model-space texts of an extraction, whitespace collapsed. Text inside block definitions (the standard bar-shape blocks) and text without a position are left out. */
export function positionedTexts(items: readonly ExtractItem[]): Tx[] {
  const out: Tx[] = [];
  for (const it of items) {
    if (it.group !== "text" || it.source.block || !it.source.bbox || !it.source.layout) continue;
    const plain = typeof it.value.plain === "string" ? it.value.plain : it.text;
    const text = plain.replace(/\s+/g, " ").trim();
    if (!text) continue;
    const rot = typeof it.value.rotation_deg === "number" ? it.value.rotation_deg : 0;
    if (Math.abs(Math.sin((rot * Math.PI) / 180)) > 0.1) continue;
    const h = typeof it.value.height === "number" && it.value.height > 0 ? it.value.height : DEFAULT_HEIGHT;
    out.push({ text, x: it.source.bbox[0], y: it.source.bbox[1], h, layout: it.source.layout, layer: it.source.layer ?? "", ...(it.source.handle ? { handle: it.source.handle } : {}) });
  }
  return out;
}

/** The label in capitals without its colon, dash, equals sign or full stops: "Dwg. No. :-" reads "DWG NO". */
export const labelOf = (t: Tx): string => t.text.toUpperCase().replace(/[\s:=\-.]+$/g, "").replace(/\./g, "").replace(/\s+/g, " ");

/** The text lines that follow a label: right of it (at least minDx), from up above its baseline to drop below it, top line first. */
export function linesAfter(label: Tx, texts: readonly Tx[], o: { minDx: number; up: number; drop: number }): Tx[] {
  return texts.filter((t) => t !== label && t.layout === label.layout && t.x >= label.x + o.minDx && t.y <= label.y + o.up && label.y - t.y <= o.drop).sort((a, b) => b.y - a.y || a.x - b.x);
}

/** Texts on the label's row, to its right, left to right. A text taller than the label sits on the same row when its baseline is within a row's height. */
export function rightOf(label: Tx, texts: readonly Tx[], o: { minDx?: number; tol?: number } = {}): Tx[] {
  const tol = o.tol ?? 1.15 * label.h;
  return texts.filter((t) => t !== label && t.layout === label.layout && Math.abs(t.y - label.y) <= tol && t.x > label.x + (o.minDx ?? 0.5)).sort((a, b) => a.x - b.x);
}

/** Texts under the label (up to drop below it, no more than `dx` to the side), nearest first. */
export function below(label: Tx, texts: readonly Tx[], o: { drop: number; dx: number; minDrop?: number }): Tx[] {
  return texts
    .filter((t) => t !== label && t.layout === label.layout && label.y - t.y >= (o.minDrop ?? 0.4) && label.y - t.y <= o.drop && Math.abs(t.x - label.x) <= o.dx)
    .sort((a, b) => label.y - a.y - (label.y - b.y) || Math.abs(a.x - label.x) - Math.abs(b.x - label.x));
}

export const round = (n: number, dp = 0): number => { const f = 10 ** dp; return Math.round(n * f) / f; };

/** Evidence for a value read from texts: where it sits (sheet name and position) and the words as printed. */
export function evidenceOf(page: number, sheet: string, at: Tx, quote?: string): Evidence {
  return { page, sheet, quote: (quote ?? at.text).slice(0, 300), region: [round(at.x), round(at.y), round(at.x), round(at.y)], origin: "text" };
}
