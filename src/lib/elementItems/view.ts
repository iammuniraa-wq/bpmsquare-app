import type { BomLineOut, LeftOut, RouteOut } from "./types";
import type { MissingComponent, TypeSummary } from "./plan";

// What the Items tab receives: a flat, client-safe summary of a plan (no database ids beyond the product id, no write instructions).

export type PreviewRow = {
  sku: string; name: string; type_code: string | null; pieces: number; drawing_no: string; rev_label: string;
  action: "create" | "update" | "unchanged" | "locked"; note: string | null; components: number; left_out: number; hours: number;
};

export type PreviewSample = { sku: string; lines: BomLineOut[]; left_out: LeftOut[]; route: RouteOut[] };

export type Preview = {
  available: true;
  rules: { source: "workspace" | "default"; item_group: string };
  counts: { elements: number; create: number; update: number; unchanged: number; locked: number; bom_lines: number; duplicates: number; no_code: number; attr_elements: number };
  types: TypeSummary[];
  missing: MissingComponent[];
  rows: PreviewRow[];
  truncated: boolean;
  sample: PreviewSample | null;
  /** One line per operation and type: what the route proposal holds. */
  routes: { type_code: string; operation: string; hours_per_piece: number; elements: number }[];
  link_table_pending: boolean;
  /** The element schedule carried no extra columns (migration 0267 pending, or the file had none): rebar and accessories cannot be read. */
  no_schedule_columns: boolean;
};

export type Unavailable = { available: false; reason: "no_rules" | "no_drawings" | "no_products" | "pending"; message: string };

export const MAX_PREVIEW_ROWS = 1500;
