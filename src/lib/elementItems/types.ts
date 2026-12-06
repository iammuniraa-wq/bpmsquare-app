// Element -> item and bill of materials: the shapes of the rule set (docs/design/pcbs-element-items-2026-12-07.md).
// Pure (no server import): the project screen uses the same types. The rule set is DATA held per workspace in
// tenants.config.element_items; the defaults a workspace starts from come from its extension (src/extensions/<slug>), never from here.

/** What a component quantity is multiplied by. `attr` reads a number the schedule carried for the element (a rebar weight, a count of anchors). */
export const BASES = ["per_m3", "per_m2", "per_m", "per_t", "per_piece", "attr"] as const;
export type Basis = (typeof BASES)[number];

export const BASIS_LABEL: Record<Basis, string> = {
  per_m3: "m3 of concrete", per_m2: "m2 of area", per_m: "m of length", per_t: "t of weight", per_piece: "piece", attr: "schedule column",
};

export type Confidence = "high" | "medium" | "low";

export type ComponentLine = {
  id: string;
  /** What the component is called in the client's own sheet (shown to people, never sent anywhere). */
  label: string;
  /** The ERP item number of the raw material. Empty = the client has not given one yet: the line is reported, never written. */
  sku: string;
  basis: Basis;
  /** The rate per basis unit, or (for `attr`) the factor that turns the schedule column into the component's unit (kg -> t is 0.001). */
  qty: number;
  /** Basis `attr` only: the schedule column's header as the reader names it. */
  attr?: string;
  /** The unit of the quantity this line writes (the component's ERP unit). */
  uom: string;
  /** Whole pieces: the result is rounded up (spacers, sheets). */
  round_up?: boolean;
  scrap_pct?: number;
  confidence?: Confidence;
  /** A question for the client or a reminder, shown beside the line. */
  note?: string;
};

/** The lines that apply to the element types listed (`*` = every type). */
export type ComponentSet = { id: string; label: string; types: string[]; lines: ComponentLine[] };

/** One operation of the proposed route: hours = basis quantity x `hours`. */
export type OperationRule = {
  id: string;
  name: string;
  types: string[];
  basis: Basis;
  attr?: string;
  hours: number;
  route_group?: string;
  resource_group?: string;
  note?: string;
};

export type ElementItemConfig = {
  /** The ERP item group written to products.category of every finished item. */
  item_group: string;
  /** The finished item's unit (products.uom): one piece. */
  uom: string;
  /** A regular expression with one group: the type code inside the element number, when the schedule has no type column. */
  type_code_pattern: string;
  /** Type code -> what it is called. A code without a name is shown as the code. */
  types: Record<string, string>;
  /** Schedule columns that carry height, width and thickness in metres (in that order); they are written into the item's name. */
  dim_attrs?: string[];
  sets: ComponentSet[];
  operations: OperationRule[];
};

/** An element as the engine needs it (the released-elements reader's row, narrowed). */
export type EngineElement = {
  element_code: string | null;
  element_type: string | null;
  building?: string | null;
  qty: number;
  volume_m3: number | null;
  area_m2: number | null;
  length_m: number | null;
  weight_t: number | null;
  attrs?: Record<string, unknown> | null;
};

export type BomLineOut = { sku: string; label: string; qty: number; uom: string; scrap_pct: number; confidence: Confidence; note?: string };
/** A line the rules produce but that cannot be written, and why. */
export type LeftOut = { label: string; sku: string; qty: number | null; uom: string; reason: string; kind: "needs_code" | "no_basis" };
export type RouteOut = { name: string; hours: number; route_group: string | null; resource_group: string | null };

export type ItemSpec = {
  sku: string;
  name: string;
  category: string;
  uom: string;
  type_code: string | null;
  pieces: number;
  lines: BomLineOut[];
  left_out: LeftOut[];
  route: RouteOut[];
};
