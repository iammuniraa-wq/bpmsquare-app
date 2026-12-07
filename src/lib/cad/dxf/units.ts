import type { UnitsInfo } from "../types";

// $INSUNITS to metres. Lengths in the file are in drawing units; every geometry quantity we show is converted to metres here, once.
const TABLE: Record<number, [string, number]> = {
  1: ["inches", 0.0254], 2: ["feet", 0.3048], 3: ["miles", 1609.344], 4: ["millimetres", 0.001], 5: ["centimetres", 0.01], 6: ["metres", 1],
  7: ["kilometres", 1000], 8: ["microinches", 2.54e-8], 9: ["mils", 2.54e-5], 10: ["yards", 0.9144], 11: ["angstroms", 1e-10],
  12: ["nanometres", 1e-9], 13: ["microns", 1e-6], 14: ["decimetres", 0.1], 15: ["decametres", 10], 16: ["hectometres", 100],
};

/**
 * The file states its unit ($INSUNITS 1..16) or it does not (0 or absent). When it does not, a metric file ($MEASUREMENT 1, or unknown)
 * is taken as millimetres and an imperial one as inches, and the result says it was assumed so the screen can warn.
 */
export function resolveUnits(insunits: number | null, measurement: number | null): UnitsInfo {
  const known = insunits != null ? TABLE[insunits] : undefined;
  if (known) return { code: insunits, name: known[0], metresPerUnit: known[1], assumed: false };
  if (measurement === 0) return { code: insunits, name: "inches (assumed)", metresPerUnit: 0.0254, assumed: true };
  return { code: insunits, name: "millimetres (assumed)", metresPerUnit: 0.001, assumed: true };
}
