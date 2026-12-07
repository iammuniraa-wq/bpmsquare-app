import type { DrawingLayout } from "../drawingModel";
import type { UnitsInfo } from "../types";

// $INSUNITS is what the drawing program was told, not what the drawer drew in: shop drawings drawn in millimetres are often saved as "inches".
// A paper layout is plotted 1:1, so its drawn extent in drawing units over its paper size in millimetres gives the unit the sheet really
// uses. When the stated unit makes the sheet several times larger or smaller than its paper, and another common unit fits, that one is used
// and the result is marked assumed (so every quantity in metres is low confidence and the screen says why).

const CANDIDATES: { code: number; name: string; metres: number }[] = [
  { code: 4, name: "millimetres", metres: 0.001 }, { code: 5, name: "centimetres", metres: 0.01 }, { code: 6, name: "metres", metres: 1 }, { code: 1, name: "inches", metres: 0.0254 },
];

/** How the stated unit measures against the sheets: 1 is a sheet that is exactly its paper size. */
function fit(unitsPerPaperMm: number, metresPerUnit: number): number { return (unitsPerPaperMm * metresPerUnit) / 0.001; }

export function correctUnits(stated: UnitsInfo, layouts: readonly DrawingLayout[]): UnitsInfo | null {
  const sizes = layouts.filter((l) => l.kind === "paper" && l.paper).map((l) => Math.max(l.paper![0], l.paper![1]));
  if (sizes.length === 0) return null;
  // A layout whose own size was not linked takes the commonest size of the others (sheets of one file share a paper).
  const counts = new Map<number, number>();
  for (const z of sizes) counts.set(z, (counts.get(z) ?? 0) + 1);
  const common = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
  const ratios: number[] = [];
  for (const l of layouts) {
    if (l.kind !== "paper" || !l.extents) continue;
    const size = l.paper ? Math.max(l.paper[0], l.paper[1]) : common;
    const w = Math.max(l.extents[2] - l.extents[0], l.extents[3] - l.extents[1]);
    if (w > 0 && size > 0) ratios.push(w / size);
  }
  if (ratios.length === 0) return null;
  const r = Math.min(...ratios);
  const now = fit(r, stated.metresPerUnit);
  if (now >= 0.4 && now <= 2.5) return null;
  const best = CANDIDATES.filter((c) => c.metres !== stated.metresPerUnit).map((c) => ({ c, f: fit(r, c.metres) })).filter((x) => x.f >= 0.5 && x.f <= 2).sort((a, b) => Math.abs(Math.log(a.f)) - Math.abs(Math.log(b.f)))[0];
  if (!best) return null;
  return { code: best.c.code, name: `${best.c.name} (assumed)`, metresPerUnit: best.c.metres, assumed: true };
}
