// VeveyCRM domain model — the Account is the hub; everything carries account_id.
// Mirrors the LOCKED data model in PROJECT.md §3.

import type { SegmentFilter } from "@/lib/marketingSegmentation";
import type { QuoteOutcome, LossReason } from "@/lib/constants";
import type { GeometryModel as EstimatorGeometryModel } from "@/lib/estimator/geometry/types";
import type {
  TemplateInput as EstimatorTemplateInput,
  TemplateRate as EstimatorTemplateRate,
  TemplateRule as EstimatorTemplateRule,
  QuoteGranularity as EstimatorQuoteGranularity,
  EstimateComponent as EstimatorComponent,
  EstimateLineSource as EstimatorLineSource,
  DrawingMapRule as EstimatorDrawingMapRule,
  TemplateVisual as EstimatorTemplateVisual,
} from "@/lib/estimator/types";

export type AccountType = "prospect" | "oem" | "direct" | "end_customer";

export type Account = {
  id: string;
  /** Tenant-scoped business ID (ACC-0001, 0061) -- display/reference only, never a mutation key. */
  ref?: string | null;
  name: string;
  type: AccountType;
  // Address
  address_line1: string | null;
  address_line2: string | null;
  city: string | null;
  state: string | null;
  postal_code: string | null;
  country: string | null;
  // Communication
  phone: string | null;
  phone2: string | null;
  email: string | null;
  email2: string | null;
  website: string | null;
  // Business
  industry: string | null;
  employee_count: string | null;
  annual_revenue: string | null;
  gstin: string | null;
  notes: string | null;
  // The OEM that referred this account (when type = end_customer).
  referred_by_account_id: string | null;
  created_at: string;
  custom_data: Record<string, unknown> | null;
  marketing_opt_out: boolean;
  /** Entity extra ids this customer sees on printed documents ("selected customers" ids, 0251). Absent while 0251 is pending. */
  print_ids?: string[] | null;
  /** ISO 639-1 (0143). Present only once that migration is applied. */
  preferred_language?: string | null;
  /** Coverage (0101) -- auto-resolved from the account's matching OWNER
   * coverage, never hand-picked from a dropdown. Null when no OWNER
   * coverage matches. Recomputed after every create/update. */
  owner_user_id: string | null;
  // Saudi e-invoicing buyer data (0219, einvoicing_ksa): present only once that migration is applied.
  vat_number?: string | null;
  crn?: string | null;
  name_ar?: string | null;
  buyer_type?: import("@/lib/einvoicing/rules").BuyerType | null;
  address_building?: string | null;
  address_district?: string | null;
  /** Encrypted at rest (an individual's ID), like the other PII on an account. */
  buyer_id_number?: string | null;
  buyer_id_scheme?: string | null;
};

export type MarketingCampaignStatus = "draft" | "sending" | "sent" | "failed";

export type MarketingCampaign = {
  id: string;
  name: string;
  subject: string;
  body: string;
  status: MarketingCampaignStatus;
  account_types: AccountType[];
  include_account_ids: string[];
  exclude_account_ids: string[];
  manual_emails: string[];
  filters: SegmentFilter[];
  match: "all" | "any";
  sent_count: number;
  failed_count: number;
  skipped_count: number;
  created_by: string | null;
  created_at: string;
  sent_at: string | null;
  template_id: string | null;
  custom_message: string | null;
  /** Newsletter Studio (0142). Absent until that migration is applied; null on every campaign that does not send a newsletter. */
  newsletter_version_id?: string | null;
  languages?: string[];
  fallback_language?: string | null;
  topic?: string | null;
};

export type MarketingRecipientStatus = "pending" | "sent" | "failed" | "skipped_opt_out" | "skipped_no_email"
  | "skipped_no_consent" | "skipped_no_contact" | "skipped_no_language";

export type MarketingCampaignRecipient = {
  id: string;
  campaign_id: string;
  account_id: string | null;
  manual_email: string | null;
  email: string | null;
  status: MarketingRecipientStatus;
  error: string | null;
  sent_at: string | null;
  /** The language this person was sent (Newsletter Studio, 0142). */
  lang?: string | null;
};

/** A saved, reusable audience definition -- same shape as a campaign's own
 * ad hoc targeting rule, so it can be loaded into the picker as a starting
 * point for a new campaign. `filters`/`match` are the rule-based
 * segmentation conditions built in the drag-and-drop Segmentation builder;
 * see lib/marketingSegmentation.ts. */
export type MarketingTargetGroup = {
  id: string;
  name: string;
  account_types: AccountType[];
  include_account_ids: string[];
  exclude_account_ids: string[];
  manual_emails: string[];
  filters: SegmentFilter[];
  match: "all" | "any";
  created_by: string | null;
  created_at: string;
};

export type Contact = {
  id: string;
  /** CON-0001 (0061) -- display/reference only. */
  ref?: string | null;
  account_id: string;
  name: string;
  role: string | null;
  department: string | null;
  phone: string | null;
  phone2: string | null;
  phone3: string | null;
  email: string | null;
  email2: string | null;
  website: string | null;
  linkedin_url: string | null;
  birthday: string | null;
  // Contact's own address (may differ from account address)
  address_line1: string | null;
  address_line2: string | null;
  city: string | null;
  state: string | null;
  postal_code: string | null;
  country: string | null;
  notes: string | null;
  custom_data: Record<string, unknown> | null;
  /** ISO 639-1 (0143). Present only once that migration is applied; read by the Newsletter Studio's language rule. */
  preferred_language?: string | null;
};

export type Site = {
  id: string;
  account_id: string;
  label: string;
  address: string | null;
};

export type Asset = {
  id: string;
  /** AST-0001 (0061) -- display/reference only. */
  ref?: string | null;
  account_id: string | null; // null = company-owned loaner stock
  kind: "motor" | "transformer" | "pump" | "generator" | "panel";
  name: string;
  make: string | null;       // manufacturer, e.g. "Crompton Greaves"
  model: string | null;      // model / frame number, e.g. "ND315S-2"
  rating: string | null;     // e.g. "75 kW · 415V"
  rpm: string | null;        // e.g. "1480"
  // Motor/generator nameplate fields — see supabase/migrations/0033_asset_nameplate_fields.sql
  frame_type: string | null;
  insulation_class: string | null;
  connection: string | null;
  duty: string | null;
  ambient_temp: string | null;
  output_kw: string | null;
  stator_voltage: string | null;
  stator_current: string | null;
  excitation_voltage: string | null;
  excitation_current: string | null;
  frequency: string | null;
  serial: string | null;
  notes: string | null;      // service history or remarks
  is_loaner: boolean;
  loaner_status: "available" | "on_loan" | null; // null when not loaner stock
  custom_data: Record<string, unknown> | null;
};

export type Contract = {
  id: string;
  account_id: string;
  ref: string;
  // The OEM/holder billed for AMC-covered jobs.
  holder_account_id: string | null;
  status: "active" | "expired" | "draft";
  start_date: string | null;
  end_date: string | null;
  value: number | null;
};

/** "converted" (0120): the lead became an opportunity -- see leads/[id]/convert. */
export type LeadStatus = "new" | "inspecting" | "quoted" | "won" | "lost" | "converted";

export type Lead = {
  id: string;
  account_id: string;
  title: string;
  source: "oem_referral" | "amc" | "direct" | "campaign" | "form" | "inbound";
  /** Set when source === "campaign" -- which sent campaign generated this
   * lead, via the click-through "I'm interested" link. */
  source_campaign_id: string | null;
  /** Set when source === "form" (0172) -- which form the person filled in. */
  source_form_id?: string | null;
  status: LeadStatus;
  created_at: string;
};

export type QuoteOfferType = "quotation" | "technical" | "budgetary" | "supply" | "repair";

export type Quote = {
  id: string;
  account_id: string;
  ref: string;
  type: QuoteOfferType;
  status: "draft" | "sent" | "approved" | "rejected";
  business_status?: "pending" | "po_received";
  // The business RESULT -- fully independent of status (see
  // QuoteStatusDef.is_closed, which only tracks pipeline position, not
  // win/loss). Can be set any time, including before status reaches a
  // closed state (e.g. marked "lost" while still "sent"); a closed status
  // always requires a decided (non-"open") outcome -- enforced server-side.
  outcome: QuoteOutcome;
  // Loss Intelligence (0088): filed when outcome goes lost/dropped, cleared
  // when it returns to open/won. Structured reason + free-text nuance.
  loss_reason?: LossReason | null;
  loss_note?: string | null;
  total: number;
  created_at: string;
  // The business date on the quote, back-datable by the user. Falls back to
  // created_at on rows written before the column existed.
  quote_date?: string | null;
  // Date profile (0059): inquiry_date is business-entered; submitted_at and
  // closed_at auto-stamp on first send / terminal transition but accept
  // manual override; updated_at is system-maintained on every edit.
  inquiry_date: string | null;
  submitted_at: string | null;
  closed_at: string | null;
  updated_at: string;
  valid_until: string | null;
  notes: string | null;
  terms?: string | null;
  scope_of_work?: string | null;
  entity_id?: string | null;
  name?: string | null;
  contact_id?: string | null;
  ref_no?: string | null;
  pr_no?: string | null;
  po_number?: string | null;
  po_amount?: number | null;
  discount_type?: "pct" | "fixed";
  discount_pct?: number;
  discount_fixed?: number;
  gst_rate?: number | null;
  asset_ids?: string[];
  revision: number;
  selected_option_id?: string | null;
  // Custom-field values for this quote (see custom_fields table +
  // AdaptObjectDrawer) -- keyed by field_key. Column exists in the DB and is
  // already read/written by the API routes and QuoteForm's cfValues editor;
  // was just missing from this type.
  custom_data?: Record<string, unknown> | null;
  // Free-form quote metadata written by POST /api/quotes and carried through
  // revise/copy. Existed in the DB (and code) long before this type knew it
  // -- see 0047_schema_drift_reconcile.sql.
  meta?: Record<string, unknown> | null;
  // Set once a newer version has been created from this quote (0071) -- this
  // row is then read-only everywhere, regardless of its own status. Null for
  // the current/latest version in a revision chain.
  superseded_by?: string | null;
};

// One row per revision of a quote — tracks what changed between versions.
export type QuoteRevision = {
  id: string;
  quote_id: string;
  rev: number;
  date: string;
  description: string;
};

export type QuoteLine = {
  id: string;
  quote_id: string;
  description: string;
  uom?: string | null;
  qty: number;
  rate: number;
  discount_pct?: number;
  amount: number;
  group_id?: string | null;
  group_label?: string | null;
  group_type?: string | null;
  sl_no?: string | null;
  group_description?: string | null;
  category?: PricingCategory | null;
  deduction?: number;
  inventory_item_id?: string | null;
  /** Product the line was inserted from (0098) -- link only; the line keeps its copied text/rate. */
  product_id?: string | null;
  /** The stored pricing document that produced the rate (0113), when the
   *  engine priced this line; its guardrail flags, derived server-side. */
  pricing_document_id?: string | null;
  pricing_flags?: { code: string; policy: "warn" | "block" | "approve"; floor_pct?: number; actual_pct?: number }[] | null;
  /** Quantity break (0116, sales-engine-architecture.md §3.4): this row is
   *  an alternative-quantity pricing of `break_of`, priced at `break_qty`. */
  break_of?: string | null;
  break_qty?: number | null;
  /** Whether this row counts toward the document total (0116) -- false for
   *  an unselected alternative-group line or an unselected break. Every
   *  plain line defaults true. */
  is_selected?: boolean;
};

export type WorkOrderStatus =
  | "scheduled"
  | "in_progress"
  | "completed"
  | "invoiced";

// Every work order is authorized by exactly one commercial wrapper:
// a quote (billable) or a contract (AMC-covered). PROJECT.md §3.
export type WorkOrder = {
  id: string;
  account_id: string;
  ref: string;
  case_id: string | null;
  asset_id: string | null;
  technician_id: string | null;
  authorized_by: { kind: "quote"; id: string } | { kind: "contract"; id: string };
  status: WorkOrderStatus;
  scheduled_for: string | null;
  description: string | null;
  notes: string | null;
  custom_data: Record<string, unknown> | null;
};

export type InvoiceStatus = "draft" | "sent" | "partial" | "paid" | "overdue" | "cancelled";

export type Invoice = {
  id: string;
  tenant_id: string;
  account_id: string;
  contact_id: string | null;
  ref: string;
  work_order_id: string | null;
  quote_id: string | null;
  case_id: string | null;
  contract_id: string | null;
  entity_id: string | null;
  status: InvoiceStatus;
  total: number;
  paid_amount: number;
  due_date: string | null;
  discount_type: "pct" | "fixed";
  discount_pct: number;
  discount_fixed: number;
  notes: string | null;
  terms: string | null;
  custom_data: Record<string, unknown> | null;
  created_by: string | null;
  created_at: string;
  issued_at: string | null;
  // Saudi e-invoicing (0219, einvoicing_ksa). Present only once that migration is applied and only meaningful in a
  // workspace with the flag; absent everywhere else.
  einvoice_doc_type?: import("@/lib/einvoicing/rules").EinvoiceDocType | null;
  einvoice_uuid?: string | null;
  einvoice_seq?: number | null;
  einvoice_unit?: string | null;
  original_invoice_id?: string | null;
  credit_reason?: string | null;
  supply_date?: string | null;
  // ZATCA direct (0295): the status of the document sent to ZATCA, written by the server only.
  einvoice_status?: "prepared" | "submitted" | "cleared" | "reported" | "rejected" | "failed" | null;
  einvoice_document_id?: string | null;
  einvoice_env?: "sandbox" | "simulation" | "production" | null;
};

export type InvoiceLine = {
  id: string;
  tenant_id: string;
  invoice_id: string;
  sl_no: string | null;
  description: string;
  uom: string | null;
  qty: number;
  rate: number;
  amount: number;
  // Saudi e-invoicing (0219, einvoicing_ksa).
  vat_category?: import("@/lib/einvoicing/rules").VatCategory | null;
  vat_rate?: number | null;
  vat_exemption_reason?: string | null;
  /** ZATCA exemption code (VATEX-SA-...) for a Z, E or O line (0295). */
  vat_exemption_code?: string | null;
};

// Employee -- pure master data (0057). A person on the org's books; may or
// may not have a Business User (login). Deliberately NOT the Technician
// object, which is a field-service work record -- an office/sales employee
// is not a technician, and conflating them was explicitly rejected.
export type Employee = {
  id: string;
  tenant_id: string;
  first_name: string;
  last_name: string;
  employee_code: string | null;
  email: string | null;
  phone: string | null;
  department: string | null;
  designation: string | null;
  valid_from: string | null;
  valid_to: string | null;
  status: "active" | "inactive";
  created_at: string;
  updated_at: string;
  // WFM columns (0062) — only meaningful when the tenant's wfm feature is on.
  employment_type: "full_time" | "contractor";
  shift_id: string | null;
  site_id: string | null;
  wfm_role: "employee" | "supervisor";
  /** KAN-29. null = follow the workspace setting. */
  self_service_override: boolean | null;
  /** KAN-29 part 2. Which remote punches the phone offers; only meaningful with self_service_override = true. */
  remote_mode?: "wfh" | "site" | "both" | null;
  /** 0294. Left out of every attendance report and count (the product's own support staff). Absent column = false. */
  exclude_from_reports?: boolean;
  technician_id: string | null;
  enrolled_photo_path: string | null;
  consent_recorded_at: string | null;
};

// Standard Quote -- a deliberately independent object, not the (separate)
// Quotation object's type/status/config system. See supabase/migrations/
// 0053_standard_quotes.sql for why it's kept apart.
export type StandardQuoteStatus = "draft" | "sent" | "accepted" | "rejected" | "expired";

export type StandardQuote = {
  id: string;
  tenant_id: string;
  ref: string;
  account_id: string;
  contact_id: string | null;
  status: StandardQuoteStatus;
  valid_until: string | null;
  terms: string | null;
  notes: string | null;
  subtotal: number;
  total: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  sent_at: string | null;
  template_id: string | null;
  header_discount_pct: number;
  tax_pct: number;
  shipping_amount: number;
  intro_text: string | null;
  inquiry_date: string | null;
  closed_at: string | null;
  /** What the PDF prints for unchosen options/quantities (0118) --
   *  src/lib/sales/printOptions.ts. null = print all, greyed out. */
  print_options?: { alternatives?: "all" | "chosen"; breaks?: "all" | "chosen" } | null;
  /** The deal this quote belongs to (0120). Optional, never required. */
  opportunity_id?: string | null;
  /** Tenant-defined fields (0209), cf_-prefixed keys only. Absent while 0209 is pending. */
  custom_data?: Record<string, unknown> | null;
  /** The two front-block fields of a framed quotation, the legal entity that issues it (config.entities id), the per-quotation
   *  sections, and where the quote came from (0251). All absent while 0251 is pending. */
  subject?: string | null;
  project_title?: string | null;
  entity_id?: string | null;
  doc_sections?: DocSections | null;
  source_type?: StandardQuoteSourceType | null;
  source_id?: string | null;
  /** Revision history (0252): the number of the latest issued revision (null = none yet) and where the working copy stands. */
  current_revision?: number | null;
  revision_state?: "draft" | "issued" | null;
  /** The reason typed when "Revise" was pressed; written into the next revision row when it is issued (0252). */
  pending_revision_reason?: string | null;
};

export type StandardQuoteSourceType = "email" | "estimate" | "drawing" | "lead" | "opportunity" | "standard_quote" | "quotation" | "project" | "direct";

export type StandardQuoteLine = {
  id: string;
  tenant_id: string;
  standard_quote_id: string;
  sl_no: string | null;
  description: string;
  uom: string | null;
  qty: number;
  rate: number;
  discount_pct: number;
  amount: number;
  /** The catalog product behind the line (0114) -- what "Price with engine"
   *  prices. Free-text lines have none. */
  product_id?: string | null;
  /** The stored pricing document that produced the rate, and the guardrail
   *  flags it carried (0114) -- derived server-side, mirrors quote_lines. */
  pricing_document_id?: string | null;
  pricing_flags?: { code: string; policy: string; floor_pct?: number; actual_pct?: number }[] | null;
  /** Alternative option groups (0116) -- same model Quotations already has:
   *  a group_id ties lines together, group_type "alternative" means only
   *  one group's lines count toward the total (is_selected on its lines). */
  group_id?: string | null;
  group_label?: string | null;
  group_type?: string | null;
  /** Quantity break (0116, sales-engine-architecture.md §3.4): this row is
   *  an alternative-quantity pricing of `break_of`, priced at `break_qty`. */
  break_of?: string | null;
  break_qty?: number | null;
  /** Whether this row counts toward the document total (0116). */
  is_selected?: boolean;
  /** Rep's per-line PDF override (0118): false hides the row from the
   *  PDF. Presentation only -- never changes what is charged. */
  show_on_pdf?: boolean;
  /** Internal cost per unit (0278): never printed, never in the v1 API or a customer export. */
  unit_cost?: number | null;
};

/** Opportunity / deal (0120, Sales Engine Piece B, docs/
 *  sales-engine-architecture.md §4): a pursuit with a customer. */
export type Opportunity = {
  id: string;
  tenant_id: string;
  /** OPP-0001 -- display/reference only. */
  ref: string | null;
  account_id: string;
  contact_id: string | null;
  lead_id: string | null;
  source: string | null;
  source_campaign_id: string | null;
  title: string;
  description: string | null;
  /** A value from config.opportunity_stages (DEFAULT_OPPORTUNITY_STAGES). */
  stage: string;
  outcome: QuoteOutcome;
  loss_reason: LossReason | null;
  loss_note: string | null;
  expected_close: string | null;
  /** §4.4: the latest linked quote's subtotal, else the lines' total. Stored. */
  amount: number;
  currency: string | null;
  /** Stored: override if set, else the stage hint (later the win rubric). */
  probability: number | null;
  probability_override: number | null;
  probability_override_reason: string | null;
  owner_id: string | null;
  team: { user_id: string; role: string }[];
  competitor: string | null;
  approval_status: string | null;
  custom_data: Record<string, unknown> | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  closed_at: string | null;
  /** When the stage last changed (from the change log); used for "days in stage". */
  stage_since?: string | null;
};

/** The §3.1 document line, on an opportunity. Same columns as
 *  StandardQuoteLine minus the print-only ones. */
export type OpportunityLine = Omit<StandardQuoteLine, "standard_quote_id"> & { opportunity_id: string };

/** Tenant-authored security preset (0122, Fence Configurator Phase C,
 *  docs/fence-configurator-architecture.md §7). NOT a fixed 3-tier enum
 *  (owner decision #2, 2026-09-07) -- every field is renameable/deletable
 *  in Settings, like opportunity_stages or product_categories. */
export type FenceSecurityProfile = {
  id: string;
  tenant_id: string;
  label: string;
  blurb: string | null;
  post_spacing_m: number;
  embedment_m: number;
  pipe_class: string;
  sort_order: number;
  custom_data: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
};

/** One configured fence run (0122). Becomes a Standard Quote once priced
 *  (Phase D) -- standard_quote_id is set at that point, not before. */
export type FenceProject = {
  id: string;
  tenant_id: string;
  /** FNC-0001 -- display/reference only. */
  ref: string | null;
  account_id: string | null;
  contact_id: string | null;
  name: string;
  layout: "open_run" | "closed_perimeter";
  total_length_m: number;
  security_profile_id: string | null;
  fabric_height_m: number;
  mesh_spec: string | null;
  coating: string | null;
  status: "draft" | "quoted" | "won" | "lost";
  standard_quote_id: string | null;
  custom_data: Record<string, unknown> | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

/** Child of a fence project (§3 record identity: its own id is what
 *  Update/Delete key on once created -- fence_project_id only resolves
 *  the relationship at create time). */
export type FenceGate = {
  id: string;
  tenant_id: string;
  fence_project_id: string;
  gate_type: "single_swing" | "double_swing" | "sliding";
  width_m: number;
  position_m: number | null;
  created_at: string;
};

/** A file stored against a Standard Quote (0119): customer communication,
 *  or a spreadsheet the lines were created from. */
export type StandardQuoteAttachment = {
  id: string;
  tenant_id: string;
  standard_quote_id: string;
  file_name: string;
  storage_path: string;
  mime_type: string | null;
  size_bytes: number;
  note: string | null;
  uploaded_by: string | null;
  created_at: string;
};

// Standard Quote branded templates -- an ordered list of blocks a tenant can
// reorder, show/hide, and (for the two free-text ones) author content for.
// "letterhead"/"quote_meta"/"bill_to"/"line_items"/"totals" are structural --
// always rendered, reorder only, no visibility toggle -- everything else is
// optional. See supabase/migrations/0054_standard_quote_templates.sql.
export type StandardQuoteTemplateBlockType =
  | "letterhead" | "quote_meta" | "bill_to" | "intro_text" | "line_items"
  | "totals" | "notes" | "terms" | "signature" | "footer_text"
  | "specs_table" | "cta_banner"
  // Framed documents (PDF redesign, slice 1): structured blocks that carry their content in `data`.
  | "front_block" | "clause_section" | "scope_matrix" | "closing";

/** The record fields a front-block row can show. `cf:<key>` reads a custom field. */
export type FrontField =
  | "date" | "ref" | "account" | "account_phone" | "account_email" | "contact" | "contact_phone" | "contact_email"
  | "project_title" | "subject" | "valid_until" | "inquiry_date" | `cf:${string}`;
export type FrontRow = { label: string; field: FrontField; label2?: string; field2?: FrontField };
/** `title` and `reference_label` are what the page frame's title band prints ("QUOTATION", "RFQ #"). */
export type FrontBlockData = { rows: FrontRow[]; greeting?: string; opening?: string; title?: string; reference_label?: string };

/** One lettered clause. `edit` = the text of this item is written per quotation (the sample's "dynamic" text). */
/** `band` prints the heading as a coloured sub-band (the sample's "EX-FACTORY (PRODUCTION) ONLY" row). */
export type ClauseItem = { id: string; heading?: string; text: string; sub?: string[]; edit?: boolean; band?: boolean };
export type ClauseSectionData = { title: string; numbered: boolean; items: ClauseItem[]; optional?: boolean; page_break?: boolean };

export type MatrixRow = { id: string; text: string };
export type ScopeMatrixData = { title: string; columns: [string, string, string]; remark: boolean; rows: MatrixRow[] };

export type LineItemsData = { preset?: "boq"; total_label?: string; note?: string };
export type ClosingData = { text: string; regards: string; signatory_name?: string; signatory_title?: string };

export type StandardQuoteBlockData = FrontBlockData | ClauseSectionData | ScopeMatrixData | LineItemsData | ClosingData;

/** What a quotation holds per document for the blocks marked "edit per document" (standard_quotes.doc_sections, keyed by block id). */
export type DocSectionEntry = {
  hidden?: boolean;
  /** Clause items rewritten for this quotation, by item id. */
  items?: Record<string, { text?: string; sub?: string[] }>;
  /** Scope matrix: 0 = the first column, 1 = the second, 2 = the third ("N/A"), by row id. */
  ticks?: Record<string, 0 | 1 | 2>;
  remarks?: Record<string, string>;
  extra_rows?: MatrixRow[];
  /** The whole matrix does not apply: it collapses to one row with this reason. */
  not_applicable?: string;
};
export type DocSections = Record<string, DocSectionEntry>;

export const STANDARD_QUOTE_REQUIRED_BLOCKS: StandardQuoteTemplateBlockType[] = [
  "letterhead", "quote_meta", "bill_to", "line_items", "totals",
];

export type StandardQuoteTemplateBlock = {
  id: string;
  type: StandardQuoteTemplateBlockType;
  visible: boolean;
  content?: string;
  /** Structured content of a framed-document block (front_block, clause_section, scope_matrix, closing; line_items preset). */
  data?: StandardQuoteBlockData;
};

export type StandardQuoteTemplate = {
  id: string;
  tenant_id: string;
  name: string;
  is_default: boolean;
  accent_color: string | null;
  logo_position: "left" | "center" | "right";
  blocks: StandardQuoteTemplateBlock[];
  created_at: string;
  updated_at: string;
};

export type InvoicePayment = {
  id: string;
  tenant_id: string;
  invoice_id: string;
  amount: number;
  paid_on: string;
  method: string | null;
  reference: string | null;
  note: string | null;
  created_by: string | null;
  created_at: string;
};

export type TechnicianStatus = "active" | "on_leave" | "inactive";

export type Technician = {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  skills: string | null;
  certifications: string[];          // e.g. ["HV License (IS 5571)", "DGA Certified"]
  cert_expiry: Record<string, string>; // cert name → YYYY-MM-DD expiry
  status: TechnicianStatus;
  base_location: string | null;
  max_visits_per_day: number;
};

export type LeaveReason = "vacation" | "sick" | "training" | "other";

export type TechnicianLeave = {
  id: string;
  technician_id: string;
  from_date: string; // YYYY-MM-DD
  to_date: string;   // YYYY-MM-DD (inclusive)
  reason: LeaveReason;
  notes: string | null;
};

export type VisitStatus = "planned" | "in_progress" | "completed" | "cancelled";

export type VisitLog = {
  id: string;
  work_order_id: string;
  technician_id: string;
  account_id: string;
  visit_date: string;              // YYYY-MM-DD

  // ── Travel out ───────────────────────────────────────────────────────
  travel_start_time: string | null; // "HH:MM" — left base / home
  travel_distance_km: number | null;
  arrived_time: string | null;      // arrived at customer site

  // ── On-site work ─────────────────────────────────────────────────────
  work_start_time: string | null;
  break_start_time: string | null;
  break_end_time: string | null;
  work_end_time: string | null;

  // ── Return travel ────────────────────────────────────────────────────
  return_start_time: string | null;
  return_end_time: string | null;   // back at base

  // ── Visit summary ────────────────────────────────────────────────────
  work_done: string | null;
  parts_used: string | null;
  customer_feedback: string | null;
  next_action: string | null;
  needs_escalation: boolean;
  customer_acknowledged: boolean;

  status: VisitStatus;
};

// Unified timeline — one job visibly travels across pillars. PROJECT.md §4.
export type Activity = {
  id: string;
  account_id: string;
  pillar: "marketing" | "sales" | "service" | "field" | "finance";
  text: string;
  at: string;
};

// ── Case module ──────────────────────────────────────────────────────────────

export type CaseStatus =
  | "intake"           // unit received at gate, intake photos taken
  | "inspection"       // technician inspecting, inspection photos taken
  | "report_sent"      // inspection report sent to customer
  | "report_approved"  // customer approved findings
  | "quote_sent"       // quotation sent
  | "quote_approved"   // customer approved quote, repair authorized
  | "in_repair"        // repair work underway
  | "qa"               // quality check post-repair
  | "ready"            // ready for pickup / dispatch
  | "closed"           // delivered, case complete
  | "buyback"          // customer sold unit to Vikas
  | "scrapped";        // unit deemed uneconomical, scrapped

export type CaseType = "amc" | "adhoc" | "direct";

export type ServiceCase = {
  id: string;
  account_id: string;
  ref: string;
  type: CaseType;
  status: CaseStatus;
  asset_id: string | null;
  asset_ids: string[];       // full list of linked assets; asset_id mirrors asset_ids[0] for backward compat
  equipment_label: string;   // human description, e.g. "Crompton 75 kW 3-Ph IM · CG-75-2291"
  complaint: string;         // customer-reported issue
  symptom: string | null;    // additional symptom detail, separate from complaint
  assigned_to: string | null; // technician_id
  intake_at: string;
  closed_at: string | null;
  quote_id: string | null;
  contract_id: string | null;
  has_loaner: boolean;
  loaner_asset_id: string | null; // which loaner unit was dispatched (optional)
  parent_case_id: string | null;  // set when this is a sub-case of another case
  disposition: "repair" | "buyback" | "scrap" | null;
  notes: string | null;
  custom_data: Record<string, unknown> | null;
};

// ── Page layout builder ───────────────────────────────────────────────────────

export type LayoutSection = {
  id: string;                          // 'core' | 'lines' | 'notes' | 'work_orders' | UUID
  kind: "builtin" | "custom_fields";
  label: string;
  field_keys: string[];                // for custom_fields: ordered cf_ keys in this section
  hidden?: boolean;                    // dashboard widgets: toggled off but kept in order
};

export type PageLayout = LayoutSection[];

// ── Pricing catalog & text fragments ─────────────────────────────────────────

export type PricingCategory = "labour" | "material" | "testing" | "transport";

export type PricingItem = {
  id: string;
  category: PricingCategory;
  description: string;
  unit: string;
  rate: number;
  notes: string | null;
};

export type FragmentCategory = "line_item" | "notes" | "terms" | "sow";

export type TextFragment = {
  id: string;
  label: string;
  category: FragmentCategory;
  text: string;
};

// A subject+body pair a user can pick between when sending an email, with
// {{variable}} placeholders resolved at send time (see lib/emailTemplates.ts).
// category exists so invoice/report templates can be added later without a
// schema change, even though only "quote" is wired to actually send today.
export type EmailTemplateCategory = "quote" | "invoice" | "report" | "rfq";

export type EmailTemplate = {
  id: string;
  category: EmailTemplateCategory;
  name: string;
  subject: string;
  body: string;
  is_default: boolean;
  created_at: string;
};

export type CasePhoto = {
  id: string;
  case_id: string;
  stage: "intake" | "inspection" | "final";
  url: string;
  caption: string;
  taken_at: string;
};

export type InspectionReport = {
  id: string;
  case_id: string;
  findings: string;
  recommendations: string;
  estimated_cost: number | null;
  status: "draft" | "sent" | "approved" | "rejected";
  sent_at: string | null;
  approved_at: string | null;
};

export type SupplierType = "vendor" | "subcontractor" | "both";
export type SupplierStatus = "active" | "inactive";

export type Supplier = {
  id: string;
  /** SUP-0001 (0061) -- display/reference only. */
  ref?: string | null;
  tenant_id: string;
  name: string;
  type: SupplierType;
  city: string | null;
  phone: string | null;
  email: string | null;
  gstin: string | null;
  notes: string | null;
  status: SupplierStatus;
  custom_data: Record<string, unknown> | null;
  created_at: string;
  /** 0290: absent while pending. */
  address?: string | null;
};

// ── Project Estimator (0131, docs/estimator-architecture.md) ─────────────────

export type EstimateStatus = "draft" | "quoted" | "won" | "lost";

/** A tenant-authored estimating template: inputs, rates and ordered rule
 *  lines. `version` bumps on every edit; an estimate remembers the version it
 *  was computed with and keeps its own lines. */
export type EstimateTemplate = {
  id: string;
  tenant_id: string;
  name: string;
  description: string | null;
  /** Free text, e.g. "precast". */
  trade: string | null;
  /** Geometry module key (0131); null = formula-only template, no 3D model. */
  geometry: string | null;
  version: number;
  is_active: boolean;
  inputs: EstimatorTemplateInput[];
  rates: EstimatorTemplateRate[];
  rules: EstimatorTemplateRule[];
  quote_granularity: EstimatorQuoteGranularity;
  /** 0213 (absent while it is pending): the catalogue card and the AI template pick. */
  keywords?: string[] | null;
  icon?: string | null;
  /** A starter template: read-only, changed by "Copy to customise". */
  locked?: boolean;
  customer_visible?: boolean;
  /** 0215 (absent while it is pending): which DXF layers feed which number input (drawing intake). */
  drawing_map?: EstimatorDrawingMapRule[] | null;
  /** 0235 (absent while it is pending): the picture built from the inputs for a template with no bespoke 3D model. */
  visual?: EstimatorTemplateVisual | null;
  custom_data: Record<string, unknown> | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

/** Cost-bearing snapshot written by a compute (internal: never customer-facing). */
export type EstimateTotals = {
  cost_total: number;
  margin_pct: number;
  margin_amount: number;
  price: number;
  vat_pct: number;
  vat: number;
  price_incl_vat: number;
  by_group: { key: string; name: string; cost: number; wbs_code?: string; line_count?: number }[];
  by_component: Partial<Record<EstimatorComponent, number>>;
  /** Rule codes of product lines with no unit cost yet (the estimate is not quotable). */
  unpriced?: string[];
  /** Product rules whose SKU matched no product in this workspace. */
  unresolved?: string[];
  /** How each product rule was priced: "engine", "product_cost" or "kit_rollup". */
  pricing?: Record<string, string>;
  /** Rates of the template that took their value from a product's cost price: rate key -> the product, its cost and the date of that cost. */
  rate_sources?: Record<string, { sku: string; name: string; cost: number; as_of: string | null }>;
  warnings?: string[];
  computed_at?: string;
};

export type Estimate = {
  id: string;
  tenant_id: string;
  /** EST-0001 -- display/reference only, never a mutation key. */
  ref: string | null;
  name: string;
  account_id: string | null;
  contact_id: string | null;
  template_id: string | null;
  template_version: number | null;
  status: EstimateStatus;
  /** The input values the lines were computed from, keyed by input key. */
  params: Record<string, number | string | boolean>;
  currency: string | null;
  margin_pct: number;
  totals: EstimateTotals | null;
  /** Snapshot of the pieces the estimate was priced with (0131); null for a formula-only template. */
  model: EstimatorGeometryModel | null;
  standard_quote_id: string | null;
  notes: string | null;
  custom_data: Record<string, unknown> | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

/** Child of an estimate (§3 record identity: its own id is what Update/Delete
 *  key on once created -- estimate_id only resolves the relationship at
 *  create time). unit_cost/cost_total are internal. */
export type EstimateLine = {
  id: string;
  tenant_id: string;
  estimate_id: string;
  sort_order: number;
  code: string | null;
  group_key: string | null;
  description: string;
  uom: string | null;
  qty: number;
  waste_pct: number;
  unit_cost: number | null;
  cost_total: number | null;
  component: EstimatorComponent | null;
  product_id: string | null;
  source: EstimatorLineSource;
  element_ref: string | null;
  wbs_code: string | null;
  custom_data: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
};

// ── Products ──────────────────────────────────────────────────────────────────

export type ProductStatus = "active" | "inactive";

/** Sellable catalog item (0098) — what the business SELLS (goods or a
 * service plan), distinct from inventory_items (stocked parts). list_price
 * is the external price; cost_price is internal (margin work) and is kept
 * out of the v1 API payload. */
export type Product = {
  id: string;
  /** PRD-0001 — display/reference only. */
  ref?: string | null;
  tenant_id: string;
  name: string;
  sku: string | null;
  category: string | null;
  /** Second level of the tenant-configured category tree (0099). */
  sub_category?: string | null;
  uom: string | null;
  description: string | null;
  list_price: number | null;
  cost_price: number | null;
  /** When cost_price was last confirmed (0113) -- the pricing engine's
   *  source ladder treats an old figure as stale, never as current. */
  cost_price_as_of?: string | null;
  /** What one unit consumes, for cost-based pricing (0113): [{ path, qty,
   *  kind? }]. Absent = one bought-in part priced at cost_price. */
  cost_sheet?: { path: string; qty: number; kind?: string }[] | null;
  /** The product's own quantity breaks (0118), local or ERP-synced:
   *  [{ from, rate }] -- rate null means "price it normally at that qty".
   *  Offered by the Standard Quote add-line panel. */
  qty_breaks?: { from: number; rate: number | null }[] | null;
  tax_percent: number | null;
  /** Days from order to delivery when nothing is in stock (0212). Master-data availability on a sales order adds it to today. Absent while 0212 is pending. */
  lead_time_days?: number | null;
  status: ProductStatus;
  custom_data: Record<string, unknown> | null;
  created_at: string;
  updated_at?: string;
  /** Coverage (0101) -- segment ids this product is restricted to selling
   * within. Empty = sellable everywhere (today's behaviour, unchanged). */
  available_segment_ids: string[];
  /** Preferred (current) supplier (0132). Absent from the row while 0132 is
   *  pending -- every reader must treat undefined as "no supplier support
   *  yet", not as "no supplier chosen". Never exposed through the v1 API,
   *  LIST_SOURCES or MCP: who supplies a product is commercially sensitive,
   *  the same reason cost_price stays internal. */
  supplier_id?: string | null;
  /** Item type key (0133), validated against the tenant's list in config.item_types
   *  (src/lib/products/itemTypes.ts). Null / absent = unclassified. */
  item_type?: string | null;
};

// ── Coverage (0101) ──────────────────────────────────────────────────────────
// Team = people. Segment = a saved rule over accounts. Coverage = the
// wiring joining them with a role -- see supabase/migrations/0101_coverage.sql
// for the full design rationale.

export type CoverageRole = "owner" | "overlay" | "service";

export type Team = {
  id: string;
  tenant_id: string;
  name: string;
  lead_user_id: string | null;
  custom_data: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
};

export type TeamMember = {
  id: string;
  tenant_id: string;
  team_id: string;
  user_id: string;
  created_at: string;
};

export type Segment = {
  id: string;
  tenant_id: string;
  code: string;
  name: string;
  filters: SegmentFilter[];
  match: "all" | "any";
  /** Explicit named-account overrides -- ORed with the filter match. */
  account_ids: string[];
  custom_data: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
};

export type Coverage = {
  id: string;
  tenant_id: string;
  segment_id: string;
  team_id: string;
  role: CoverageRole;
  /** Owner-conflict precedence -- lower wins. Irrelevant to overlay/service. */
  priority: number;
  /** Matches config.integration_push.endpoints[].id; null = tenant default. */
  erp_endpoint_id: string | null;
  /** The Call webhook its accounts go to (0202); read only with the webhooks_library flag on. */
  webhook_id?: string | null;
  effective_from: string;
  effective_to: string | null;
  custom_data: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
};

// ── Inventory ─────────────────────────────────────────────────────────────────

export type InventoryItemStatus = "active" | "inactive";

export type InventoryItem = {
  id: string;
  /** INV-0001 (0061) -- display/reference only. */
  ref?: string | null;
  tenant_id: string;
  sku: string | null;
  name: string;
  description: string | null;
  category: string | null;
  uom: string;
  supplier_id: string | null;
  qty_on_hand: number;
  reorder_level: number | null;
  unit_cost: number | null;
  status: InventoryItemStatus;
  notes: string | null;
  custom_data: Record<string, unknown> | null;
  created_at: string;
};

export type InventoryTransactionType = "receipt" | "adjustment";

export type InventoryTransaction = {
  id: string;
  tenant_id: string;
  inventory_item_id: string;
  type: InventoryTransactionType;
  qty_delta: number;
  balance_after: number;
  reference_type: "purchase_order_line" | "manual" | null;
  reference_id: string | null;
  note: string | null;
  created_by: string | null;
  created_at: string;
};

// ── Purchase Orders ──────────────────────────────────────────────────────────

export type PurchaseOrderStatus = "draft" | "sent" | "partially_received" | "received" | "cancelled";

export type PurchaseOrder = {
  id: string;
  tenant_id: string;
  ref: string;
  supplier_id: string;
  quote_id: string | null;
  case_id: string | null;
  status: PurchaseOrderStatus;
  order_date: string | null;
  expected_date: string | null;
  notes: string | null;
  terms: string | null;
  total: number;
  custom_data: Record<string, unknown> | null;
  created_by: string | null;
  created_at: string;
  // 0290: absent from the row while the migration is pending.
  delivery_terms?: string | null;
  payment_terms?: string | null;
  delivery_period?: string | null;
  discount?: number | null;
  other_charges?: number | null;
  tax_amount?: number | null;
  currency?: string | null;
  buyer_id?: string | null;
  entity_id?: string | null;
  remarks?: string | null;
  source?: "app" | "d365" | null;
  erp_id?: string | null;
  erp_synced_at?: string | null;
};

export type PurchaseOrderLine = {
  id: string;
  tenant_id: string;
  po_id: string;
  inventory_item_id: string | null;
  /** Set on lines raised from an RFQ award (0130); absent on hand-made lines. */
  product_id?: string | null;
  sl_no: number | null;
  description: string;
  uom: string | null;
  qty_ordered: number;
  qty_received: number;
  rate: number;
  amount: number;
  item_code?: string | null;
  discount?: number | null;
};

// ABM (0180-0182): the entity types live with their vocabulary in src/lib/abm/types.ts.
export type { AbmProgram, AbmTargetAccount, AbmBuyingGroupMember } from "./abm/types";

// ── Quality (migration 0291) ─────────────────────────────────────────────
export type QualityTemplate = {
  id: string; tenant_id: string; name: string; code: string | null; stage: import("@/lib/quality/types").QualityStage; product_group: string | null;
  definition: import("@/lib/quality/types").TemplateDef; version: number; active: boolean; starter_key: string | null; created_by: string | null; created_at: string; updated_at: string;
};
export type QualityCheck = {
  id: string; tenant_id: string; ref: string | null; client_id: string | null; template_id: string | null; template_name: string; template_version: number;
  stage: import("@/lib/quality/types").QualityStage; definition: import("@/lib/quality/types").TemplateDef;
  status: import("@/lib/quality/types").CheckStatus; outcome: import("@/lib/quality/types").CheckOutcome | null;
  result: import("@/lib/quality/types").CheckResult; signoffs: import("@/lib/quality/types").Signoff[]; comment: string | null; check_date: string;
  project_id: string | null; project_label: string | null; place_label: string | null; bay_label: string | null;
  source_type: import("@/lib/quality/types").SourceType; source_id: string | null; source_ref: string | null; recheck_of: string | null;
  rfi_status: import("@/lib/quality/types").RfiStatus; rfi: import("@/lib/quality/types").Rfi | null;
  submitted_by: string | null; submitted_at: string | null; done_at: string | null; cancel_reason: string | null; cancelled_by: string | null; cancelled_at: string | null;
  custom_data: Record<string, unknown>; created_by: string; created_at: string; updated_at: string;
};
export type QualitySubject = {
  id: string; tenant_id: string; owner_type: import("@/lib/quality/types").OwnerType; owner_id: string; position: number; label: string;
  element_item_id: string | null; piece_no: number | null; plan_entry_id: string | null; outcome: "pass" | "fail" | null; created_at: string;
};
export type QualityTestSample = {
  id: string; tenant_id: string; ref: string | null; status: import("@/lib/quality/types").SampleStatus; project_id: string | null; project_label: string | null;
  mix_ref: string; cast_date: string; place_label: string | null; shift: string | null; specimen: import("@/lib/quality/types").Specimen;
  diameter_mm: number | null; height_mm: number | null; side_mm: number | null; required_mpa: number; ages: number[]; specimens_per_age: number;
  slump_mm: number | null; concrete_temp_c: number | null; air_temp_c: number | null; note: string | null; check_id: string | null; cancel_reason: string | null;
  custom_data: Record<string, unknown>; created_by: string; created_at: string; updated_at: string;
};
export type QualityTestResult = {
  id: string; tenant_id: string; sample_id: string; age_days: number; specimen_no: number; tested_on: string; weight_g: number | null; load_kn: number;
  strength_mpa: number; density_kg_m3: number | null; entered_by: string; created_at: string;
};
export type QualityNcr = {
  id: string; tenant_id: string; ref: string | null; status: import("@/lib/quality/types").NcrStatus; title: string; description: string | null;
  raised_by: string; raised_dept: string | null; against_dept: string | null; cause: string | null; project_id: string | null; project_label: string | null;
  check_id: string | null; check_item: string | null; sample_id: string | null; disposition: import("@/lib/quality/types").Disposition | null; disposition_note: string | null;
  correction: string | null; correction_owner: string | null; correction_target: string | null; correction_done: string | null;
  root_cause: string | null; corrective_action: string | null; corrective_owner: string | null; corrective_target: string | null; corrective_done: string | null;
  cost_amount: number | null; cost_note: string | null; hold: boolean; approvals: import("@/lib/quality/types").ApprovalStep[];
  closed_at: string | null; cancel_reason: string | null; custom_data: Record<string, unknown>; created_at: string; updated_at: string;
};
