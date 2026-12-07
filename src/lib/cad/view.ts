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

export type FileView = { name: string | null; kind: "dxf" | "dwg" | "rvt" | null; size: number | null; cap: number; tooLarge: boolean };

export type ExtractionAnswer = {
  available: boolean;
  canRun: boolean;
  file: FileView;
  extraction: ExtractionView | null;
  /** Rows per group (filtered by the search text when there is one). */
  counts?: Record<string, number>;
  items?: ItemView[];
  total?: number;
};
