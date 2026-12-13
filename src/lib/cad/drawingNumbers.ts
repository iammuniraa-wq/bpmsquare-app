import { numberPatternProblem, type CadMappingConfig } from "./config";

// Reading a drawing number or a file name into the product it belongs to (docs/design/pcbs-cad-extraction.md, PCBS answers 2026-12-07):
// V2C-IPL-1001 is the product, V2C-IPL-1001A and V2C-IPL-1001B are further sheets of it, V2C-IPL-1001R is its rebar drawing, and a file name
// may carry a revision and a description after the number ("V2C-IPL-1001-C-EXTERNAL WALL"). Pure; the pattern is data.

export type NumberRole = "main" | "sheet" | "rebar";

export type ParsedNumber = {
  /** The product's number, without any suffix. */
  base: string;
  suffix: string | null;
  role: NumberRole;
  /** The revision and the description a file name carried after the number. */
  rev: string | null;
  tail: string | null;
  /** The element type inside the number (IPL), when the pattern finds one. */
  typeCode: string | null;
  /** Set when the number is not a product at all (a type the workspace lists as skipped), with the reason. */
  skip: string | null;
};

export const cleanNumber = (raw: string): string => raw.slice(0, 400).replace(/\\/g, "/").split("/").pop()!.replace(/\.(pdf|dxf|dwg|rvt|ifc|png|jpe?g)$/i, "").replace(/\s+/g, " ").trim().toUpperCase();

export function parseDrawingNumber(raw: string, cfg: CadMappingConfig["numbers"], drawingTypeName?: string | null): ParsedNumber | null {
  const text = cleanNumber(raw);
  if (!text || numberPatternProblem(cfg.pattern)) return null;
  const m = new RegExp(cfg.pattern).exec(text);
  const g = m?.groups;
  if (!g?.base) return null;
  const suffix = g.suffix ?? null;
  const role: NumberRole = suffix === null ? "main" : cfg.rebarSuffixes.map((s) => s.toUpperCase()).includes(suffix) ? "rebar" : "sheet";
  let typeCode: string | null = null;
  try { typeCode = new RegExp(cfg.typePattern).exec(g.base)?.[1] ?? null; } catch { typeCode = null; }
  const skipSet = new Set(cfg.skipTypes.map((s) => s.toUpperCase()));
  const typeWords = (drawingTypeName ?? "").toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
  const hit = (typeCode && skipSet.has(typeCode)) ? typeCode : typeWords.find((w) => skipSet.has(w)) ?? null;
  return { base: g.base, suffix, role, rev: g.rev ?? null, tail: g.tail ?? null, typeCode, skip: hit ? `${hit} drawings are not products, so nothing is proposed from them` : null };
}

/**
 * A number the rules do not know, or a sheet whose main drawing is not in the register, is read as a product of its own: the whole number is
 * the base. Owner decision 2026-12-13: a file is always read; the number rules only decide how sheets are grouped, never whether a file is read.
 */
export function ownProduct(raw: string, cfg: CadMappingConfig["numbers"], drawingTypeName?: string | null): ParsedNumber {
  const base = cleanNumber(raw);
  let typeCode: string | null = null;
  try { typeCode = new RegExp(cfg.typePattern).exec(base)?.[1] ?? null; } catch { typeCode = null; }
  const skipSet = new Set(cfg.skipTypes.map((s) => s.toUpperCase()));
  const typeWords = (drawingTypeName ?? "").toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
  const hit = (typeCode && skipSet.has(typeCode)) ? typeCode : typeWords.find((w) => skipSet.has(w)) ?? null;
  return { base, suffix: null, role: "main", rev: null, tail: null, typeCode, skip: hit ? `${hit} drawings are not products, so nothing is proposed from them` : null };
}

/** The numbers a product's sibling drawings can carry: the rebar drawing and the extra sheets. */
export function siblingNumbers(base: string, cfg: CadMappingConfig["numbers"]): { rebar: string[]; sheets: string[] } {
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");
  const rebar = cfg.rebarSuffixes.map((s) => `${base}${s.toUpperCase()}`);
  const sheets = letters.filter((l) => !cfg.rebarSuffixes.map((s) => s.toUpperCase()).includes(l)).map((l) => `${base}${l}`);
  return { rebar, sheets };
}

/** The same product: equal bases, ignoring case and spaces. */
export const sameProduct = (a: string, b: string): boolean => a.replace(/\s+/g, "").toUpperCase() === b.replace(/\s+/g, "").toUpperCase();
