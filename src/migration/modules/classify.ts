import type { ModuleDef, ModuleId } from "./types";

// What a dropped file is, and which step of which module a data file feeds. Deterministic: the name and the headings decide, never the AI.

export type FileKind = "requirements" | "data" | "archive" | "other";

export function kindOfName(name: string): FileKind {
  const n = name.toLowerCase();
  if (/\.(pdf|docx)$/.test(n)) return "requirements";
  if (/\.zip$/.test(n)) return "archive";
  if (/\.(xlsx|xlsm|csv|tsv|txt)$/.test(n)) return "data";
  return "other";
}

export const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, "");
/** "12_Customer_Master.xlsx" -> "Customer_Master": no folder, no extension, no sort number in front. */
export const baseName = (name: string): string => (name.split(/[\\/]/).pop() ?? name).replace(/\.[A-Za-z0-9]+$/, "").replace(/^\d+[\s._-]*/, "");

export type Placement = { module: ModuleId; step: string; score: number };
const NAME_POINTS = 3;
const HEADING_CAP = 6;
export const MIN_SCORE = 3;

function scoreOf(base: string, columns: readonly string[], names: readonly string[], headings: readonly string[]): number {
  const nameHit = names.some((r) => new RegExp(r, "i").test(base));
  const have = new Set(columns.map(norm));
  const hits = headings.filter((h) => have.has(norm(h))).length;
  return (nameHit ? NAME_POINTS : 0) + Math.min(hits, HEADING_CAP);
}

/** The best step for a data file, or null when nothing reaches the minimum or two steps tie (the user places it then). */
export function placeData(defs: readonly ModuleDef[], name: string, columns: readonly string[]): { best: Placement | null; ranked: Placement[] } {
  const base = baseName(name);
  const ranked: Placement[] = [];
  for (const m of defs) {
    if (!m.available) continue;
    for (const s of m.steps) {
      if ((s.kind !== "object" && s.kind !== "entity") || !s.signals) continue;
      const score = scoreOf(base, columns, s.signals.names, s.signals.headings);
      if (score > 0) ranked.push({ module: m.id, step: s.id, score });
    }
  }
  ranked.sort((a, b) => b.score - a.score);
  const [first, second] = ranked;
  const best = first && first.score >= MIN_SCORE && (!second || second.score < first.score) ? first : null;
  return { best, ranked: ranked.slice(0, 5) };
}
