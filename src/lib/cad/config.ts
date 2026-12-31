import type { Confidence } from "./types";

// The rules of reading a workspace's shop drawings, as DATA: how a drawing number is built, which drawings are not products, how a strength
// or a catalogue line becomes an ERP item. The starting set comes from the workspace's extension (src/extensions/<slug>); nothing here names
// a tenant. An empty table is a valid state: the line then says "code needed" and nothing is invented.

export type ItemMap = {
  /** The ERP item number. Empty = not given yet: the line is shown as "code needed" and is never sent. */
  sku: string;
  /** What the item is called in the client's own sheet (shown to people only). */
  label?: string;
  /** The unit the ERP item is counted in, and the factor from the quantity as read (kg to t is 0.001). */
  uom: string;
  factor: number;
  confidence: Confidence;
  note?: string;
};

export type AccessoryRule = ItemMap & {
  id: string;
  /** A regular expression (case-insensitive) run on the catalogue text. The first rule that matches wins. */
  match: string;
  /** The item is a stock length of this many mm: a line "L=550mm  2 PCS" goes to the BOM as 2 x 0.55 m over this length, not as 2 pieces. */
  stockLengthMm?: number;
};

export type CadMappingConfig = {
  numbers: {
    /** Named groups: base (the product's number), suffix (one letter after it), rev and tail (a revision and a description in a file name). */
    pattern: string;
    /** A suffix letter that marks the rebar drawing of the product. Any other letter marks an extra sheet of the same product. */
    rebarSuffixes: string[];
    /** Element types that are not products (matched against the type code in the number and the drawing's type name). */
    skipTypes: string[];
    /** A regular expression with one group: the element type inside the number. */
    typePattern: string;
    knownTypes: string[];
  };
  checks: {
    /** The density the stated weight is checked against (t per m3) and how far it may differ, in percent. */
    densityTPerM3: number;
    weightTolerancePct: number;
  };
  /** Concrete mix items by strength: key "40" or "40:GRAY" (colour-specific wins). */
  mixByStrength: Record<string, ItemMap>;
  /** Rebar items by diameter in mm: key "12". */
  rebarByDia: Record<string, ItemMap>;
  /** Mesh items by "<dia>@<spacing>", for example "10@200". */
  meshBy: Record<string, ItemMap>;
  accessories: AccessoryRule[];
};

export const EMPTY_CAD_MAPPING: CadMappingConfig = {
  numbers: { pattern: "^(?<base>[A-Z0-9]+(?:-[A-Z0-9]+)*-\\d{2,6})(?<suffix>[A-Z])?(?:[-_ ]+(?<rev>[A-Z]{1,2})(?:[-_ ]+(?<tail>.+))?)?$", rebarSuffixes: ["R"], skipTypes: [], typePattern: "-([A-Z]+)-\\d+$", knownTypes: [] },
  checks: { densityTPerM3: 2.5, weightTolerancePct: 2 },
  mixByStrength: {},
  rebarByDia: {},
  meshBy: {},
  accessories: [],
};

/** A pattern that compiles and keeps the shape the number reader needs; a bad one is reported, never run. */
export function numberPatternProblem(p: string): string | null {
  if (p.length > 300) return "The drawing-number pattern is too long";
  try {
    const m = new RegExp(p).exec("");
    void m;
    if (!/\(\?<base>/.test(p)) return "The drawing-number pattern needs a group named base";
  } catch {
    return "The drawing-number pattern is not a valid expression";
  }
  return null;
}
