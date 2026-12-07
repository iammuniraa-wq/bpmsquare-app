// What a shop-drawing sheet (a plotted PDF) says, as values that each carry the place they were read (page, the quoted text, the region when
// known) and who read them (the text layer, or the model). Pure types shared by the parsers, the proposer, the server and the screen.
// docs/design/pcbs-cad-extraction.md sections 3 and 5.

export type Origin = "text" | "ai" | "user";

export type Evidence = {
  page: number;
  /** A DXF has no pages: the sheet (layout) or "Model space" the words are on. The screen shows it in place of the page number. */
  sheet?: string;
  /** The words as printed, one line of the sheet. A value without a quote is never kept. */
  quote: string;
  /** minX, minY, maxX, maxY in PDF points (origin bottom left), approximate. */
  region?: [number, number, number, number];
  origin: Origin;
  /** Model readings only: the quoted words were found in the sheet's own text layer. A reading that is not verified is kept at low confidence. */
  verified?: boolean;
};

export type Cited<T> = { value: T; evidence: Evidence };

export const SPEC_NUMBER_FIELDS = ["required_qty", "area_m2", "volume_m3", "weight_t", "insulation_m2", "colour1_volume_m3", "colour2_volume_m3", "fc_mpa", "fci_mpa", "cover_mm"] as const;
export const SPEC_TEXT_FIELDS = ["colour1", "colour2", "cement", "rebar_spec", "mesh_spec"] as const;
export type SpecNumberField = (typeof SPEC_NUMBER_FIELDS)[number];
export type SpecTextField = (typeof SPEC_TEXT_FIELDS)[number];
export type SpecField = SpecNumberField | SpecTextField;

export const SPEC_LABEL: Record<SpecField, string> = {
  required_qty: "Required quantity", area_m2: "Area", volume_m3: "Concrete volume", weight_t: "Weight", insulation_m2: "Insulation",
  colour1_volume_m3: "Colour 1 volume", colour2_volume_m3: "Colour 2 volume", fc_mpa: "Strength at 28 days", fci_mpa: "Strength at stripping", cover_mm: "Cover",
  colour1: "Colour 1", colour2: "Colour 2", cement: "Cement type", rebar_spec: "Reinforcement bars", mesh_spec: "Reinforcement mesh",
};
export const SPEC_UNIT: Partial<Record<SpecField, string>> = { area_m2: "m2", volume_m3: "m3", weight_t: "t", insulation_m2: "m2", colour1_volume_m3: "m3", colour2_volume_m3: "m3", fc_mpa: "MPa", fci_mpa: "MPa", cover_mm: "mm" };

export type Spec = { [K in SpecNumberField]?: Cited<number> } & { [K in SpecTextField]?: Cited<string> };

export const TITLE_FIELDS = ["dwg_no", "rev", "job_no", "project", "client", "drawing_title"] as const;
export type TitleField = (typeof TITLE_FIELDS)[number];
export type Title = { [K in TitleField]?: Cited<string> };

export type RevisionRowRead = { rev: string; date: string; description: string; by: string; evidence: Evidence };

export type CatalogueLine = {
  /** The item number printed beside it, when there is one. */
  no: string | null;
  text: string;
  qty: number;
  /** pcs, m2, m3, m, kg, set */
  unit: string;
  evidence: Evidence;
};

export type RebarRow = {
  mark: string | null;
  dia_mm: number;
  qty: number;
  length_mm: number;
  unit_wt_kg: number;
  weight_kg: number;
  /** Bending shape dimensions A to D, in millimetres, as printed. */
  shape: number[];
  evidence: Evidence;
};

export type MeshNote = { text: string; dia_mm: number | null; spacing_mm: number | null; ref: string | null; evidence: Evidence };

/** What one page of a sheet says. */
export type PageRead = {
  page: number;
  title: Title;
  revisions: RevisionRowRead[];
  spec: Spec;
  catalogue: CatalogueLine[];
  rebar: { rows: RebarRow[]; total: Cited<number> | null } | null;
  mesh: MeshNote[];
  /** Things on this page that looked like data but could not be read (for example a schedule row with a missing number). */
  notes: string[];
};

export type SheetRead = {
  pages: PageRead[];
  /** What the deterministic reading did not find, in plain words (the model is offered these). */
  misses: string[];
  /** Where each value came from overall: "text" when the text layer gave everything, "text+ai" when the model filled gaps. */
  reader: "text" | "text+ai" | "ai";
  /** The file the reading came from; a stored reading without it is a PDF. */
  file?: "pdf" | "dxf";
};

export const SHEET_READER_VERSION = "sheet-1";
/** Both file kinds are stored under this one reader id (a revision has one file, so one reading); the migration's list of reader ids is closed. */
export const SHEET_READER_ID = "pdf_ai";
export const DXF_SHEET_READER_VERSION = "dxfsheet-1";
