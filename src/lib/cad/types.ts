import type { DrawingModel } from "./drawingModel";
// The shapes of a CAD extraction (docs/design/pcbs-cad-extraction.md, section 5). Pure: shared by the reader, the server and the screen.
// An extraction is a list of ROWS, each one value with where it came from (source) and how sure we are (confidence + reason), plus a
// COVERAGE record that accounts for every entity in the file: read, counted only, or not read with the reason. Nothing is skipped silently.

export const EXTRACT_GROUPS = ["sheet", "title", "layer", "block", "attribute", "text", "dimension", "table", "xref", "geometry", "not_read"] as const;
export type ExtractGroup = (typeof EXTRACT_GROUPS)[number];

/** The words the screen uses for each group (one meaning per word). */
export const GROUP_LABEL: Record<ExtractGroup, string> = {
  sheet: "Sheets and layouts",
  title: "Title block",
  layer: "Layers",
  block: "Blocks",
  attribute: "Block attributes",
  text: "Text",
  dimension: "Dimensions",
  table: "Tables",
  xref: "External references",
  geometry: "Geometry quantities",
  not_read: "Not read",
};

export type Confidence = "high" | "medium" | "low";
export const CONFIDENCES: readonly Confidence[] = ["high", "medium", "low"];

export type ExtractSource = {
  handle?: string;
  layer?: string;
  layout?: string;
  /** For an attribute: the block it belongs to. For a row inside a block definition: the definition. */
  block?: string;
  /** The handle of the entity this row hangs off (the INSERT of an attribute). */
  parent?: string;
  /** minX, minY, maxX, maxY in drawing units. */
  bbox?: [number, number, number, number];
  /** A PDF sheet: the page, the words as printed, where on the page (points) and who read it (text layer, model or a person). */
  page?: number;
  quote?: string;
  region?: number[];
  origin?: string;
};

export type ExtractItem = {
  group: ExtractGroup;
  key: string;
  /** What the screen shows as the value, one line. */
  text: string;
  /** The structured value (numbers keep their unit in the name: metres, square metres). */
  value: Record<string, unknown>;
  source: ExtractSource;
  confidence: Confidence;
  reason: string;
};

export type TypeCount = { found: number; read: number; counted: number; notRead: number };

export type Coverage = {
  /** Entities placed in model space or a layout (block definitions are counted apart). */
  total: number;
  /** Rows or quantities came out of them. */
  read: number;
  /** Recognised and tallied, but they carry no text or quantity we extract (a hatch, a spline). */
  counted: number;
  notRead: number;
  byType: Record<string, TypeCount>;
  notReadReasons: Record<string, number>;
  inBlockDefinitions: { blocks: number; entities: number; textRead: number };
  /** Entries of the structure tables (styles, line types ...) and objects, tallied by name. */
  structure: Record<string, number>;
  groups: Record<ExtractGroup, number>;
  /** Rows left out because a list reached its limit, by list. */
  truncated: Record<string, number>;
};

export type UnitsInfo = { code: number | null; name: string; metresPerUnit: number; assumed: boolean };

export type HeaderInfo = {
  version: string | null;
  versionName: string | null;
  units: UnitsInfo;
  measurement: number | null;
  extents: [number, number, number, number] | null;
  codepage: string | null;
  /** Where the drawable geometry was stored (a file, not rows) and how much of it. Set by the server after the read; absent when it could not be stored. */
  drawing?: DrawingInfo | null;
};

export type DrawingInfo = { path: string; primitives: number; layouts: number; simplified: boolean; bytes: number };

export type ReadOutcome =
  | { ok: true; partial: boolean; header: HeaderInfo; items: ExtractItem[]; coverage: Coverage; warnings: string[]; drawing: DrawingModel }
  | { ok: false; status: "unreadable" | "unsupported"; message: string };

export const READER_ID = "dxf";
export const READER_VERSION = "dxf-3";

export const EXTRACTION_STATUSES = ["read", "partial", "unsupported", "unreadable"] as const;
export type ExtractionStatus = (typeof EXTRACTION_STATUSES)[number];
