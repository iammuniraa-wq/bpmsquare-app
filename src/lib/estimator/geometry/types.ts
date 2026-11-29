// The exact building model (docs/estimator-architecture.md §10.1, §10.2).
//
// A geometry module turns a template's input values into a list of real
// PIECES -- every wall panel, plank, beam, column, stair flight and
// boundary-wall panel, each with a mark, size, position, erection step and
// concrete volume. The 3D viewer draws exactly these pieces and the BOM is
// summed from exactly these pieces, so what is on screen is what is priced.
// Pure data and types: no I/O, safe to import from client components.

export type Vec3 = [number, number, number];

/** A window or door cut into a panel. Metres, sill measured from the floor. */
export type PieceOpening = { w: number; h: number; sill: number; door: boolean };

export type PieceKind = "col" | "box" | "panel" | "plank" | "stair" | "equip";

export type Piece = {
  /** The mark: the code plus a running number, e.g. EW-07. Unique per model. */
  id: string;
  /** The piece family (EW, SL, ...); what vol_<code>, n_<code> and area_<code> sum over. */
  code: string;
  kind: PieceKind;
  /** Erection step, 1-based, indexes GeometryModel.step_names (index 0 is the foundation). */
  step: number;
  /** Zero-based storey the piece belongs to. */
  floor: number;
  /** Centre of the piece, metres: [x, height above ground, z]. */
  pos: Vec3;
  /** Rotation about the vertical axis, radians (0 or PI / 2). */
  rot?: number;
  /** Bounding size, metres: w across, h high, t thick (for a plank or stair t is its run). */
  dims: { w: number; h: number; t: number };
  op?: PieceOpening | null;
  /** Concrete volume, m3 (openings and hollow cores already deducted). */
  vol: number;
  /** Net face area, m2, on pieces where it matters (external panels). */
  area?: number;
  /** Design slot this piece is painted by (see GeometryModule.slots); absent = the module's default for its code. */
  slot?: string;
  /** kind "equip" only: the catalogue item drawn (e.g. "ac_split", "wc", "desk"); see viewer/equipmentMeshes.ts. */
  item?: string;
  /** kind "equip" only: the room it stands in, e.g. "office-1" (a label for the inspector and the schedule). */
  room?: string;
  /** The picture built from the inputs only: codes of the cost lines this piece stands for (a bespoke module links by mark ranges instead). */
  lines?: string[];
  /** A piece that carries its own surface: "#rrggbb", or a painted one ("proc:sand"); the site pictures paint soil, fill and plant this way. */
  colour?: string;
  /** A box whose top is another surface than its sides (the bench of a cut: strata on the face, ground on top). */
  cap?: string;
  /** Set-up drawn round the work (a fence, a cabin, a barrier): it stands for no quantity and a click goes through it. */
  dressing?: boolean;
  /** kind "equip": the few numbers its drawing needs beyond its box (how many tanks and their radius, the strips of a liner). */
  spec?: Record<string, number>;
};

/** A short caption standing in the scene (a live figure: a volume, a distance). `quiet` draws it smaller. */
export type SceneLabel = { text: string; at: Vec3; step?: number; quiet?: boolean; /** The ScenePart it belongs to. */ part?: string; /** The name of a part: shown on the whole site instead of its figures. */ name?: boolean };

/** A part of a live picture a person works on: the inputs that drive it, its pieces, and where the camera looks to show it. */
export type ScenePart = { key: string; label: string; inputs: string[]; marks: string[]; center: Vec3; radius: number };

/** A site the scene digs into: the ground colour, the hole cut in it (length x width, depth), and the metric grid drawn on it. */
export type SceneSite = { ground: string; hole: [number, number]; depth: number; grid_m: number; reach: number };

/** A part of the model a design attribute can repaint (colour, finish, texture). */
export type DesignSlot = {
  key: string;
  label: string;
  /** Material key (materialCatalog.ts) or "#rrggbb" used when no attribute sets it. */
  default: string;
};

export type GeometryModel = {
  /** Key of the module that produced it (also stored on the template). */
  geometry: string;
  pieces: Piece[];
  /** Footprint of the building, metres. */
  w: number;
  d: number;
  /** Name of each erection step; step_names[0] is the foundation. */
  step_names: string[];
  /** Things the module adjusted or assumed (clamped inputs, fallback footprint). */
  warnings: string[];
  /** Named numbers beyond the piece totals (tile counts, joint length, ...): they join the
   *  formula scope under exactly these names, which the module lists in `extra_identifiers`. */
  extras?: Record<string, number>;
  /** The module inputs this model was laid from (normalised), so a 2D drawing can re-lay itself. */
  inputs?: Record<string, number>;
  /** Closest the 3D camera starts, metres (the viewer's default suits a villa; a small model asks for less). */
  view_min_dist?: number;
  /** A model that is not made by a registered module (the picture built from the inputs) names its piece families and design slots itself. */
  families?: readonly PieceCodeInfo[];
  slots?: readonly DesignSlot[];
  /** True for a to-scale sketch drawn from the inputs, not an exact model the price is summed from. */
  illustrative?: boolean;
  /** Captions the 3D scene shows (earthworks). */
  labels?: SceneLabel[];
  /** An excavated site: the scene draws the ground with the hole and a metric grid instead of the plinth. */
  site?: SceneSite;
  /** A picture that follows the inputs as they are typed: the scene tweens from the last model to this one. */
  live?: boolean;
  /** The parts of a live picture (several only for a package of works): changing a part's input brings it into view. */
  parts?: ScenePart[];
  /** The raw input values a live picture was drawn from, so the scene can tell which part a change belongs to. */
  drawn_from?: Record<string, string | number | boolean>;
  /** The part to open on (the estimate was made for a BOQ line that is clearly that part); absent = the whole site. */
  open_part?: string;
};

export type GeometryResult = { ok: true; model: GeometryModel } | { ok: false; error: string };

export type GeometryInputSpec = {
  key: string;
  /** A template that names this module must define the input. */
  required: boolean;
  /** Value used when the template does not define an optional input. */
  default?: number;
  /** A select input (its chosen option's number) may feed this input; the default is numbers and yes/no only. */
  allow_select?: boolean;
};

export type PieceCodeInfo = { code: string; label: string };

export type GeometryModule = {
  key: string;
  label: string;
  /** Piece families the module can emit; each one exposes vol_/n_/area_ identifiers. */
  piece_codes: readonly PieceCodeInfo[];
  inputs: readonly GeometryInputSpec[];
  /** Names the module's `extras` put in the formula scope (none for a module that only emits pieces). */
  extra_identifiers?: readonly string[];
  /** Parts a template's design attributes may repaint (colour, cladding, tile finish, mesh coating). */
  slots?: readonly DesignSlot[];
  /** How the workspace draws the model: the 3D piece viewer (default) or the 2D floor plan. */
  view?: "building" | "floor_plan";
  /** Pure: same inputs, same pieces. Never throws; failure is a returned error. */
  layout(inputs: Readonly<Record<string, number>>): GeometryResult;
};

/** Per-family totals the formula engine reads. */
export type PieceFamilyTotals = { n: number; vol: number; area: number; first_mark: string | null; last_mark: string | null };
