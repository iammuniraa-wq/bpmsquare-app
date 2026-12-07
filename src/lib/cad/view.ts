import type { ProductProposal, summaryOf } from "./proposal";
import type { Confidence, Coverage, ExtractGroup, ExtractSource, ExtractionStatus, HeaderInfo } from "./types";

// What the Extraction tab receives from /api/drawings/[id]/revisions/[revId]/extraction (shared by the route and the screen).

export type ExtractionView = {
  id: string;
  reader: string;
  reader_version: string;
  status: ExtractionStatus;
  file_name: string | null;
  file_kind: string | null;
  file_size: number | null;
  file_hash: string | null;
  message: string | null;
  header: Partial<HeaderInfo>;
  coverage: Partial<Coverage>;
  warnings: string[];
  item_count: number;
  created_at: string;
  updated_at: string;
};

export type ItemView = {
  id: string;
  seq: number;
  item_group: ExtractGroup;
  key: string;
  text_value: string;
  value: Record<string, unknown>;
  source: ExtractSource;
  confidence: Confidence;
  confidence_reason: string;
};

export type FileView = { name: string | null; kind: "dxf" | "dwg" | "rvt" | null; size: number | null; cap: number; tooLarge: boolean; /** A PDF sheet: read by the sheet reader, reviewed in the Review view. */ pdf?: boolean };

/** What the Review view receives from /api/drawings/[id]/revisions/[revId]/proposal. */
export type ProposalAnswer = {
  available: boolean;
  canRun: boolean;
  /** Only a draft revision takes a proposal. */
  draft: boolean;
  pdf: boolean;
  /** The kind of sheet file this revision holds, null when it is neither. */
  file: "pdf" | "dxf" | null;
  thisDrawing: string;
  proposal: ProductProposal | null;
  products: { drawing_id: string; revision_id: string; drawing_no: string; title: string; proposal: ProductProposal; summary: ReturnType<typeof summaryOf> }[];
};

export type ExtractionAnswer = {
  available: boolean;
  canRun: boolean;
  file: FileView;
  /** The workspace has reading rules for shop drawings, so a DXF can also be reviewed (its product proposed). */
  review?: boolean;
  extraction: ExtractionView | null;
  /** Rows per group (filtered by the search text when there is one). */
  counts?: Record<string, number>;
  items?: ItemView[];
  total?: number;
};
