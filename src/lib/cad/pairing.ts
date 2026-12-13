// Pairing several dropped files into products by the drawing number in their names (V2C-IPL-1001-C-EXTERNAL WALL.pdf is the main sheet of
// V2C-IPL-1001, V2C-IPL-1001R.dxf its rebar drawing). Pure: the number rules are the workspace's own data (CadMappingConfig["numbers"]).
// Each file becomes ONE drawing with that number; the reading step later finds a product's rebar and extra sheets by the same numbers.

import { cleanNumber, parseDrawingNumber, type NumberRole } from "./drawingNumbers";
import type { CadMappingConfig } from "./config";

export type PairEntry = {
  /** Position in the list that was dropped. */
  index: number;
  name: string;
  /** The number the drawing is made under: the product's base plus its suffix letter. */
  drawing_no: string;
  role: NumberRole;
  rev: string | null;
  tail: string | null;
};
export type PairProduct = { base: string; entries: PairEntry[] };
export type PairLeftOut = { index: number; name: string; reason: string };
export type Pairing = { products: PairProduct[]; leftOut: PairLeftOut[] };

const ROLE_ORDER: Record<NumberRole, number> = { main: 0, rebar: 1, sheet: 2 };

export function pairSheets(names: readonly string[], numbers: CadMappingConfig["numbers"]): Pairing {
  const byBase = new Map<string, PairEntry[]>();
  const leftOut: PairLeftOut[] = [];
  const taken = new Map<string, string>();
  names.forEach((name, index) => {
    // A name without a number the rules know still becomes a drawing, numbered after the file, and is read on its own.
    const parsed = parseDrawingNumber(name, numbers, null) ?? { base: cleanNumber(name).slice(0, 80), suffix: null, role: "main" as NumberRole, rev: null, tail: null };
    if (!parsed.base) { leftOut.push({ index, name, reason: "The file name is empty" }); return; }
    const drawing_no = `${parsed.base}${parsed.suffix ?? ""}`;
    const key = drawing_no.toUpperCase();
    const first = taken.get(key);
    if (first) { leftOut.push({ index, name, reason: `Same drawing number as ${first}` }); return; }
    taken.set(key, name);
    const list = byBase.get(parsed.base.toUpperCase()) ?? [];
    list.push({ index, name, drawing_no, role: parsed.role, rev: parsed.rev, tail: parsed.tail });
    byBase.set(parsed.base.toUpperCase(), list);
  });
  const products = [...byBase.values()]
    .map((entries) => ({ base: entries[0].drawing_no.slice(0, entries[0].drawing_no.length - (entries[0].role === "main" ? 0 : 1)), entries: [...entries].sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || a.drawing_no.localeCompare(b.drawing_no)) }))
    .sort((a, b) => a.base.localeCompare(b.base));
  return { products, leftOut };
}

/** A title for a drawing made from a file: the description its name carried, else the number. */
export function titleFor(e: Pick<PairEntry, "drawing_no" | "tail">): string {
  const t = (e.tail ?? "").replace(/[_]+/g, " ").replace(/\s+/g, " ").trim();
  return (t || e.drawing_no).slice(0, 200);
}

/**
 * The person's own call on a sheet's role: a file the name says is a main sheet can be marked the rebar drawing, and the other way round.
 * The drawing number follows the role (the product's base, or the base plus the workspace's first rebar suffix). A change that would make
 * two sheets share one number is ignored, so the saved set can never collide. Keyed by index in the dropped list.
 */
export function withRoleOverrides(pairing: Pairing, overrides: Readonly<Record<number, "main" | "rebar">>, numbers: CadMappingConfig["numbers"]): Pairing {
  const rebarSuffix = numbers.rebarSuffixes[0]?.toUpperCase();
  const used = new Set(pairing.products.flatMap((p) => p.entries.map((e) => e.drawing_no.toUpperCase())));
  const products = pairing.products.map((p) => {
    const entries = p.entries.map((e) => {
      const want = overrides[e.index];
      if (!want || want === e.role || (want === "rebar" && !rebarSuffix)) return e;
      const no = want === "rebar" ? `${p.base}${rebarSuffix}` : p.base;
      if (used.has(no.toUpperCase())) return e;
      used.delete(e.drawing_no.toUpperCase());
      used.add(no.toUpperCase());
      return { ...e, drawing_no: no, role: want };
    });
    return { ...p, entries: entries.sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || a.drawing_no.localeCompare(b.drawing_no)) };
  });
  return { ...pairing, products };
}
