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
  /** The revision is final in D365: read-only. */
  locked?: boolean;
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

/** What the Send tab receives from /api/drawings/[id]/revisions/[revId]/proposal/product (GET), and after "Accept and create" (POST). */
export type ProductAnswer = {
  /** The workspace may send to the ERP: an admin, with the integration middleware on. */
  canSend: boolean;
  product: { id: string; sku: string; name: string; category: string | null; uom: string | null; made_from_this_drawing: boolean; lines: { sku: string; name: string; qty: number; uom: string | null }[] } | null;
  erp_linked: boolean;
  sent: { item_number: string | null; bom_id: string | null; at: string | null } | null;
  /** The product's lines are exactly the ticked ones. False after a tick changed: accept and create again. */
  in_sync: boolean;
  /** D365's answer about the BOM and route approval, and the lock. Null before anything was sent or while migration 0273 is pending. */
  fo?: FoView | null;
  /** Where the item was sent: the F&O legal entity and the environment address, for the "In D365" card. Present only once something was sent. */
  d365?: { company: string | null; url: string | null } | null;
};

/** What the Send tab and the drawing page show about approval in D365. */
export type FoView = {
  row: import("@/lib/drawings/foState").FoStateRow | null;
  /** The connection has an approver, so the CRM can approve and activate. */
  approver: boolean;
  /** The signed-in person may press it (workspace admin). */
  canApprove: boolean;
  pending: boolean;
};

export type ProductMade = {
  product_id: string; sku: string; created: boolean; updated: boolean; locked: boolean; lines_written: number; lines_removed: number; pieces: number;
  left_out: { sku: string; label: string; reason: string }[];
};
