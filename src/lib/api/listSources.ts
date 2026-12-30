import "server-only";
import { listQuotesForTenant, listAccountsForTenant, listCasesForTenant } from "@/lib/data";
import { createAdminSupabase } from "@/lib/supabase-server";
import type { QueryableField } from "./query";
import type { WorkcenterKey } from "@/lib/workcenters";
import { PROJECT_HOURS_FIELDS, loadProjectHoursRows } from "@/lib/wfm/projectHoursRows";
import { loadEstimatesForApi } from "@/lib/estimator/apiRows";
import { TENDER_BOQ_LINE_FIELDS, boqApiContext, loadBoqRowsForApi } from "@/lib/tender/boq/apiRows";
import { listTenders } from "@/lib/tender/server";
import { fetchAllRows } from "@/lib/import/server";
import { ELEMENTS_API_SCOPE, PROJECT_ELEMENT_FIELDS, loadProjectElementRows } from "@/lib/elements/apiRows";
import { loadStandardQuotesForApi } from "@/lib/api/standardQuoteRows";
import { DRAWING_API_FIELDS, loadDrawingsForApi } from "@/lib/drawings/apiRows";
import { loadSalesOrdersForApi } from "@/lib/api/salesOrderRows";
import { loadEinvoiceSummaries } from "@/lib/einvoicing/listRows";
import { ERP_INSIGHTS_API_SCOPE, ERP_ITEM_REQUIREMENT_FIELDS, ERP_PRODUCTION_ORDER_FIELDS, loadErpItemRequirements, loadErpProductionOrders } from "@/lib/erpInsights/apiRows";

// One place that defines, per list object, both its queryable-field
// whitelist and how to load its tenant-scoped, PII-decrypted rows. The v1
// REST routes, POST /api/v1/ask, AND the in-app Report Builder
// (POST /api/reports/ask) all consume this, so the field set a query is
// validated against and the rows it runs over can never drift apart. Every
// load() is tenant-scoped (session data helpers, or an explicit
// .eq("tenant_id", tenantId) on the admin client).

export type ListSource = {
  label: string;              // human name, shown to the NL model
  description: string;        // one-line disambiguator for Report Builder's
                               // routing stage (docs/ai-report-builder-architecture.md §2.2)
                               // -- "quotations" vs "quotes" reads the same to
                               // a model without this
  relatedWorkcenter: WorkcenterKey;  // Report Builder's catalog is filtered to
                                     // canViewWorkcenter() BEFORE the model ever
                                     // sees this object exists
  fields: QueryableField[];
  load: (tenantId: string) => Promise<Record<string, unknown>[]>;
};

const QUOTE_FIELDS: QueryableField[] = [
  { path: "id", type: "string" },
  { path: "ref", type: "string", searchable: true },
  { path: "status", type: "string" },
  { path: "total", type: "number" },
  { path: "revision", type: "number" },
  { path: "outcome", type: "string" },
  { path: "loss_reason", type: "string" },
  { path: "created_at", type: "date" },
  { path: "quote_date", type: "date" },
  { path: "valid_until", type: "date" },
  { path: "line_count", type: "number" },
  { path: "account.id", type: "string" },
  { path: "account.name", type: "string", searchable: true },
  // Quote-to-cash link, denormalized from this quote's own invoices at load
  // time -- makes cross-object questions ("won quotes not yet invoiced",
  // "quoted vs collected") single-object queries, which is the only kind
  // this engine runs (no join surface = no join injection surface).
  { path: "invoice_count", type: "number" },
  { path: "invoiced_total", type: "number" },
  { path: "paid_total", type: "number" },
  { path: "balance_due", type: "number" },
];

const ACCOUNT_FIELDS: QueryableField[] = [
  { path: "id", type: "string" },
  { path: "name", type: "string", searchable: true },
  { path: "type", type: "string" },
  { path: "city", type: "string", searchable: true },
  { path: "phone", type: "string", sensitive: true },
  { path: "email", type: "string", searchable: true, sensitive: true },
  { path: "created_at", type: "date" },
  { path: "referred_by.name", type: "string" },
];

const CASE_FIELDS: QueryableField[] = [
  { path: "id", type: "string" },
  { path: "ref", type: "string", searchable: true },
  { path: "type", type: "string" },
  { path: "status", type: "string" },
  { path: "equipment_label", type: "string", searchable: true },
  { path: "complaint", type: "string", searchable: true },
  { path: "disposition", type: "string" },
  { path: "has_loaner", type: "boolean" },
  { path: "intake_at", type: "date" },
  { path: "closed_at", type: "date" },
  { path: "account.id", type: "string" },
  { path: "account.name", type: "string", searchable: true },
  { path: "technician_name", type: "string" },
];

const INVENTORY_FIELDS: QueryableField[] = [
  { path: "id", type: "string" },
  { path: "sku", type: "string", searchable: true },
  { path: "name", type: "string", searchable: true },
  { path: "description", type: "string", searchable: true },
  { path: "category", type: "string", searchable: true },
  { path: "uom", type: "string" },
  { path: "qty_on_hand", type: "number" },
  { path: "reorder_level", type: "number" },
  { path: "unit_cost", type: "number" },
  { path: "supplier_id", type: "string" },
  { path: "status", type: "string" },
];

const PRODUCT_FIELDS: QueryableField[] = [
  { path: "id", type: "string" },
  { path: "ref", type: "string", searchable: true },
  { path: "sku", type: "string", searchable: true },
  { path: "name", type: "string", searchable: true },
  { path: "description", type: "string", searchable: true },
  { path: "category", type: "string", searchable: true },
  { path: "sub_category", type: "string", searchable: true },
  { path: "item_type", type: "string" },
  { path: "uom", type: "string" },
  { path: "list_price", type: "number" },
  // The price list's scales: [{ from, rate|null }]. Customer-facing list information.
  { path: "qty_breaks", type: "string" },
  { path: "tax_percent", type: "number" },
  { path: "status", type: "string" },
];

const SITE_EXPENSE_FIELDS: QueryableField[] = [
  { path: "id", type: "string" },
  { path: "ref", type: "string", searchable: true },
  { path: "project_id", type: "string" },
  { path: "status", type: "string" },
  { path: "expense_date", type: "string" },
  { path: "amount", type: "number" },
  { path: "currency", type: "string" },
  { path: "amount_project_ccy", type: "number" },
  { path: "vat_amount", type: "number" },
  { path: "vendor_text", type: "string", searchable: true },
  { path: "invoice_ref", type: "string", searchable: true },
  { path: "paid_by", type: "string" },
  { path: "document_state", type: "string" },
  { path: "erp_state", type: "string" },
  { path: "posted_amount", type: "number" },
];

const QUALITY_CHECK_FIELDS: QueryableField[] = [
  { path: "id", type: "string" },
  { path: "ref", type: "string", searchable: true },
  { path: "template_name", type: "string", searchable: true },
  { path: "stage", type: "string" },
  { path: "status", type: "string" },
  { path: "outcome", type: "string" },
  { path: "check_date", type: "string" },
  { path: "project_id", type: "string" },
  { path: "project_label", type: "string", searchable: true },
  { path: "place_label", type: "string" },
  { path: "source_ref", type: "string" },
  { path: "rfi_status", type: "string" },
  { path: "created_at", type: "string" },
];

const QUALITY_NCR_FIELDS: QueryableField[] = [
  { path: "id", type: "string" },
  { path: "ref", type: "string", searchable: true },
  { path: "title", type: "string", searchable: true },
  { path: "status", type: "string" },
  { path: "against_dept", type: "string" },
  { path: "cause", type: "string" },
  { path: "disposition", type: "string" },
  { path: "hold", type: "boolean" },
  { path: "project_id", type: "string" },
  { path: "project_label", type: "string", searchable: true },
  { path: "correction_target", type: "string" },
  { path: "corrective_target", type: "string" },
  { path: "closed_at", type: "string" },
  { path: "created_at", type: "string" },
];

const QUALITY_TEST_FIELDS: QueryableField[] = [
  { path: "id", type: "string" },
  { path: "ref", type: "string", searchable: true },
  { path: "mix_ref", type: "string", searchable: true },
  { path: "cast_date", type: "string" },
  { path: "specimen", type: "string" },
  { path: "required_mpa", type: "number" },
  { path: "status", type: "string" },
  { path: "project_id", type: "string" },
  { path: "project_label", type: "string", searchable: true },
  { path: "created_at", type: "string" },
];

const SITE_RECEIPT_FIELDS: QueryableField[] = [
  { path: "id", type: "string" },
  { path: "ref", type: "string", searchable: true },
  { path: "project_id", type: "string" },
  { path: "status", type: "string" },
  { path: "outcome", type: "string" },
  { path: "received_at", type: "string" },
  { path: "delivery_note_ref", type: "string", searchable: true },
  { path: "handed_by", type: "string", searchable: true },
  { path: "vehicle", type: "string", searchable: true },
  { path: "erp_state", type: "string" },
];

const OPPORTUNITY_FIELDS: QueryableField[] = [
  { path: "id", type: "string" },
  { path: "ref", type: "string", searchable: true },
  { path: "title", type: "string", searchable: true },
  { path: "account_id", type: "string" },
  { path: "account_name", type: "string", searchable: true },
  { path: "stage", type: "string" },
  { path: "outcome", type: "string" },
  { path: "amount", type: "number" },
  { path: "probability", type: "number" },
  { path: "expected_close", type: "date" },
  { path: "owner_id", type: "string" },
  { path: "source", type: "string" },
  { path: "competitor", type: "string", searchable: true },
  { path: "created_at", type: "date" },
  { path: "closed_at", type: "date" },
];

// GCC tender deals (0220): one row per tender deal -- the deal's own columns plus the tender block. The bid decision's REASON,
// who decided, the source e-mail, custom data and the reminders already sent are internal and are not here (see the loader).
const TENDER_FIELDS: QueryableField[] = [
  { path: "id", type: "string" },
  { path: "ref", type: "string", searchable: true },
  { path: "title", type: "string", searchable: true },
  { path: "account_name", type: "string", searchable: true },
  { path: "stage", type: "string" },
  { path: "outcome", type: "string" },
  { path: "amount", type: "number" },
  { path: "expected_close", type: "date" },
  { path: "tender_no", type: "string", searchable: true },
  { path: "issuer_name", type: "string", searchable: true },
  { path: "portal", type: "string" },
  { path: "closing_at", type: "date" },
  { path: "bid_bond_amount", type: "number" },
  { path: "bid_bond_currency", type: "string" },
  { path: "bid_bond_expiry", type: "date" },
  { path: "addenda_count", type: "number" },
  { path: "decision", type: "string" },
  { path: "decided_at", type: "date" },
  { path: "created_at", type: "date" },
];

const CONTRACT_PROJECT_FIELDS: QueryableField[] = [
  { path: "id", type: "string" },
  { path: "ref", type: "string", searchable: true },
  { path: "name", type: "string", searchable: true },
  { path: "status", type: "string" },
  { path: "source_type", type: "string" },
  { path: "account_name", type: "string", searchable: true },
  { path: "contract_value", type: "number" },
  { path: "currency", type: "string" },
  { path: "budget_total", type: "number" },
  { path: "budget_state", type: "string" },
  { path: "margin_pct", type: "number" },
  { path: "planned_end", type: "date" },
  { path: "updated_at", type: "date" },
];

const RFQ_FIELDS: QueryableField[] = [
  { path: "id", type: "string" },
  { path: "ref", type: "string", searchable: true },
  { path: "title", type: "string", searchable: true },
  { path: "status", type: "string" },
  { path: "origin_type", type: "string" },
  { path: "origin_id", type: "string" },
  { path: "origin_label", type: "string", searchable: true },
  { path: "respond_by", type: "date" },
  { path: "required_by", type: "date" },
  { path: "created_at", type: "date" },
  { path: "updated_at", type: "date" },
];

const STANDARD_QUOTE_FIELDS: QueryableField[] = [
  { path: "id", type: "string" },
  { path: "ref", type: "string", searchable: true },
  { path: "status", type: "string" },
  { path: "inquiry_date", type: "date" },
  { path: "valid_until", type: "date" },
  { path: "sent_at", type: "date" },
  { path: "closed_at", type: "date" },
  { path: "subtotal", type: "number" },
  { path: "header_discount_pct", type: "number" },
  { path: "tax_pct", type: "number" },
  { path: "shipping_amount", type: "number" },
  { path: "total", type: "number" },
  { path: "line_count", type: "number" },
  { path: "account.id", type: "string" },
  { path: "account.name", type: "string", searchable: true },
  { path: "contact_id", type: "string" },
  { path: "opportunity_id", type: "string" },
  { path: "created_at", type: "date" },
  { path: "updated_at", type: "date" },
];

const SALES_ORDER_FIELDS: QueryableField[] = [
  { path: "id", type: "string" },
  { path: "ref", type: "string", searchable: true },
  { path: "status", type: "string" },
  { path: "status_label", type: "string" },
  { path: "spine", type: "string" },
  { path: "origin", type: "string" },
  { path: "type.id", type: "string" },
  { path: "type.name", type: "string" },
  { path: "pricing_mode", type: "string" },
  { path: "currency", type: "string" },
  { path: "customer_po", type: "string", searchable: true },
  { path: "source_type", type: "string" },
  { path: "source_id", type: "string" },
  { path: "opportunity_id", type: "string" },
  { path: "subtotal", type: "number" },
  { path: "discount_total", type: "number" },
  { path: "tax_total", type: "number" },
  { path: "shipping_amount", type: "number" },
  { path: "total", type: "number" },
  { path: "line_count", type: "number" },
  // The latest Check with ERP status (passed, warning, failed, not_run): "orders that failed the credit check" is a one-object question.
  { path: "credit_check", type: "string" },
  { path: "price_check", type: "string" },
  { path: "stock_check", type: "string" },
  // The ERP's invoices for the order, rolled up (erp_documents): "orders with unpaid invoices" is a one-object question.
  { path: "invoice_count", type: "number" },
  { path: "invoiced_total", type: "number" },
  { path: "paid_total", type: "number" },
  { path: "requested_date", type: "date" },
  { path: "expected_date", type: "date" },
  { path: "confirmed_at", type: "date" },
  { path: "sent_at", type: "date" },
  { path: "account.id", type: "string" },
  { path: "account.name", type: "string", searchable: true },
  { path: "contact_id", type: "string" },
  { path: "created_at", type: "date" },
  { path: "updated_at", type: "date" },
];

const ABM_PROGRAM_FIELDS: QueryableField[] = [
  { path: "id", type: "string" },
  { path: "ref", type: "string", searchable: true },
  { path: "name", type: "string", searchable: true },
  { path: "kind", type: "string" },
  { path: "status", type: "string" },
  { path: "goal", type: "string", searchable: true },
  { path: "goal_metric", type: "string" },
  { path: "goal_target", type: "number" },
  { path: "default_tier", type: "string" },
  { path: "starts_on", type: "date" },
  { path: "ends_on", type: "date" },
  { path: "targets_count", type: "number" },
  { path: "created_at", type: "date" },
];

const ABM_TARGET_FIELDS: QueryableField[] = [
  { path: "id", type: "string" },
  { path: "program_id", type: "string" },
  { path: "program_ref", type: "string", searchable: true },
  { path: "program_name", type: "string", searchable: true },
  { path: "account.id", type: "string" },
  { path: "account.name", type: "string", searchable: true },
  { path: "tier", type: "string" },
  { path: "progress", type: "string" },
  { path: "progress_source", type: "string" },
  { path: "progress_changed_at", type: "date" },
  { path: "next_step", type: "string", searchable: true },
  { path: "next_step_due", type: "date" },
  { path: "opportunity_id", type: "string" },
  { path: "people_count", type: "number" },
  { path: "created_at", type: "date" },
];

const ESTIMATE_FIELDS: QueryableField[] = [
  { path: "id", type: "string" },
  { path: "ref", type: "string", searchable: true },
  { path: "name", type: "string", searchable: true },
  { path: "status", type: "string" },
  { path: "currency", type: "string" },
  { path: "quoted_total", type: "number" },
  { path: "quoted_total_incl_vat", type: "number" },
  { path: "account.id", type: "string" },
  { path: "account.ref", type: "string" },
  { path: "account.name", type: "string", searchable: true },
  { path: "contact.id", type: "string" },
  { path: "contact.ref", type: "string" },
  { path: "contact.name", type: "string", searchable: true },
  { path: "template.name", type: "string", searchable: true },
  { path: "created_at", type: "date" },
  { path: "updated_at", type: "date" },
];

const PROJECT_FIELDS: QueryableField[] = [
  { path: "id", type: "string" },
  { path: "ref", type: "string", searchable: true },
  { path: "name", type: "string", searchable: true },
  { path: "code", type: "string", searchable: true },
  { path: "level", type: "number" },
  { path: "parent_id", type: "string" },
  { path: "account_id", type: "string" },
  { path: "status", type: "string" },
  { path: "start_date", type: "string" },
  { path: "end_date", type: "string" },
  { path: "budget_hours", type: "number" },
  { path: "bill_rate", type: "number" },
];

const EMPLOYEE_FIELDS: QueryableField[] = [
  { path: "id", type: "string" },
  { path: "employee_code", type: "string", searchable: true },
  { path: "first_name", type: "string", searchable: true },
  { path: "last_name", type: "string", searchable: true },
  { path: "email", type: "string", searchable: true, sensitive: true },
  { path: "phone", type: "string", sensitive: true },
  { path: "department", type: "string", searchable: true },
  { path: "designation", type: "string", searchable: true },
  { path: "status", type: "string" },
  { path: "employment_type", type: "string" },
  { path: "wfm_role", type: "string" },
  { path: "valid_from", type: "date" },
  { path: "valid_to", type: "date" },
  { path: "created_at", type: "date" },
];

const INVOICE_FIELDS: QueryableField[] = [
  { path: "id", type: "string" },
  { path: "ref", type: "string", searchable: true },
  { path: "status", type: "string" },
  { path: "account.id", type: "string" },
  { path: "account.name", type: "string", searchable: true },
  { path: "quote_id", type: "string" },
  { path: "work_order_id", type: "string" },
  { path: "due_date", type: "date" },
  { path: "total", type: "number" },
  { path: "paid_amount", type: "number" },
  { path: "issued_at", type: "date" },
  // Saudi e-invoicing (0219): present on the rows only for a workspace with einvoicing_ksa on; null/absent for everyone else.
  { path: "einvoice_doc_type", type: "string" },
  { path: "einvoice_ready", type: "boolean" },
  { path: "einvoice_status", type: "string" },
];

const PO_FIELDS: QueryableField[] = [
  { path: "id", type: "string" },
  { path: "ref", type: "string", searchable: true },
  { path: "status", type: "string" },
  { path: "supplier.id", type: "string" },
  { path: "supplier.name", type: "string", searchable: true },
  { path: "quote_id", type: "string" },
  { path: "case_id", type: "string" },
  { path: "order_date", type: "date" },
  { path: "expected_date", type: "date" },
  { path: "total", type: "number" },
  { path: "created_at", type: "date" },
  { path: "delivery_terms", type: "string" },
  { path: "payment_terms", type: "string" },
  { path: "delivery_period", type: "string" },
  { path: "currency", type: "string" },
  { path: "discount", type: "number" },
  { path: "other_charges", type: "number" },
  { path: "tax_amount", type: "number" },
];

// Contact phone/email are encrypted at rest (bpmsquarecore §7) -- they are
// not selected at all here (ciphertext is useless to query and must never
// leak), so the field list simply doesn't include them.
const CONTACT_FIELDS: QueryableField[] = [
  { path: "id", type: "string" },
  { path: "ref", type: "string", searchable: true },
  { path: "name", type: "string", searchable: true },
  { path: "role", type: "string", searchable: true },
  { path: "department", type: "string", searchable: true },
  { path: "city", type: "string", searchable: true },
  { path: "state", type: "string" },
  { path: "account.id", type: "string" },
  { path: "account.name", type: "string", searchable: true },
];

const ASSET_FIELDS: QueryableField[] = [
  { path: "id", type: "string" },
  { path: "ref", type: "string", searchable: true },
  { path: "name", type: "string", searchable: true },
  { path: "kind", type: "string" },
  { path: "make", type: "string", searchable: true },
  { path: "model", type: "string", searchable: true },
  { path: "rating", type: "string" },
  { path: "serial", type: "string", searchable: true },
  { path: "is_loaner", type: "boolean" },
  { path: "loaner_status", type: "string" },
  { path: "account.id", type: "string" },
  { path: "account.name", type: "string", searchable: true },
];

const SUPPLIER_FIELDS: QueryableField[] = [
  { path: "id", type: "string" },
  { path: "ref", type: "string", searchable: true },
  { path: "name", type: "string", searchable: true },
  { path: "type", type: "string" },
  { path: "city", type: "string", searchable: true },
  { path: "status", type: "string" },
  { path: "phone", type: "string", sensitive: true },
  { path: "email", type: "string", sensitive: true },
  { path: "created_at", type: "date" },
];

const WORK_ORDER_FIELDS: QueryableField[] = [
  { path: "id", type: "string" },
  { path: "ref", type: "string", searchable: true },
  { path: "status", type: "string" },
  { path: "auth_kind", type: "string" },
  { path: "scheduled_for", type: "date" },
  { path: "account.id", type: "string" },
  { path: "account.name", type: "string", searchable: true },
  { path: "asset_name", type: "string", searchable: true },
  { path: "technician_name", type: "string", searchable: true },
  { path: "case_ref", type: "string" },
];

const LEAD_FIELDS: QueryableField[] = [
  { path: "id", type: "string" },
  { path: "title", type: "string", searchable: true },
  { path: "source", type: "string" },
  { path: "status", type: "string" },
  { path: "created_at", type: "date" },
  { path: "account.id", type: "string" },
  { path: "account.name", type: "string", searchable: true },
];

/**
 * The API scope a key must name to ask about a source. Most sources are their own scope; a few ride on the scope of the module that owns them (the hours of a
 * project are read with the "projects" scope, the lines of a tender with "tenders", the elements of a contract project with the Contract projects scope).
 */
export function askScopeFor(source: string): string {
  if (source === "project_hours") return "projects";
  if (source === "tender_boq_lines") return "tenders";
  if (source === "project_elements") return ELEMENTS_API_SCOPE;
  if (source === "erp_production_orders" || source === "erp_item_requirements") return ERP_INSIGHTS_API_SCOPE;
  return source;
}

export const LIST_SOURCES: Record<string, ListSource> = {
  quotations: {
    label: "Quotations",
    description: "Price quotes sent to customers -- status, value, outcome (won/lost), AND each quote's cash link: how much of it has been invoiced and paid (invoiced_total, paid_total, balance_due), so quote-to-cash questions are answerable here directly.",
    relatedWorkcenter: "quotations",
    fields: QUOTE_FIELDS,
    load: async (tenantId) => {
      const [quotes, { data: invoices }] = await Promise.all([
        listQuotesForTenant(tenantId),
        createAdminSupabase()
          .from("invoices")
          .select("quote_id, total, paid_amount, status")
          .eq("tenant_id", tenantId)
          .not("quote_id", "is", null)
          .neq("status", "cancelled"),
      ]);
      const cash = new Map<string, { count: number; invoiced: number; paid: number }>();
      for (const inv of invoices ?? []) {
        const c = cash.get(inv.quote_id) ?? { count: 0, invoiced: 0, paid: 0 };
        c.count += 1;
        c.invoiced += Number(inv.total ?? 0);
        c.paid += Number(inv.paid_amount ?? 0);
        cash.set(inv.quote_id, c);
      }
      return quotes.map(({ quote: q, account, lineCount }) => {
        const c = cash.get(q.id) ?? { count: 0, invoiced: 0, paid: 0 };
        return {
          id: q.id, ref: q.ref, status: q.status, total: q.total, revision: q.revision,
          outcome: q.outcome, loss_reason: q.loss_reason ?? null,
          created_at: q.created_at, quote_date: q.quote_date ?? null, valid_until: q.valid_until,
          account: account ? { id: account.id, name: account.name } : null,
          line_count: lineCount,
          invoice_count: c.count, invoiced_total: c.invoiced, paid_total: c.paid,
          balance_due: c.invoiced - c.paid,
          _links: { self: `/api/v1/quotations/${q.id}`, pdf: `/quotations/${q.id}/print`, account: `/api/v1/accounts/${q.account_id}` },
        };
      });
    },
  },
  accounts: {
    label: "Accounts",
    description: "Companies and organizations you sell to -- customers, their type, city, and relationships.",
    relatedWorkcenter: "accounts",
    fields: ACCOUNT_FIELDS,
    load: async (tenantId) => {
      const accounts = await listAccountsForTenant(tenantId);
      return accounts.map(({ account, referredBy, counts }) => ({
        id: account.id, name: account.name, type: account.type, city: account.city ?? null,
        phone: account.phone ?? null, email: account.email ?? null,
        referred_by: referredBy ? { id: referredBy.id, name: referredBy.name } : null,
        created_at: account.created_at, counts,
        _links: { self: `/api/v1/accounts/${account.id}` },
      }));
    },
  },
  cases: {
    label: "Service cases",
    description: "Customer service/repair tickets -- equipment complaint, status, disposition, technician.",
    relatedWorkcenter: "cases",
    fields: CASE_FIELDS,
    load: async (tenantId) => {
      const cases = await listCasesForTenant(tenantId);
      return cases.map(({ serviceCase: sc, account, technicianName }) => ({
        id: sc.id, ref: sc.ref, type: sc.type, status: sc.status,
        equipment_label: sc.equipment_label, complaint: sc.complaint, disposition: sc.disposition,
        has_loaner: sc.has_loaner, intake_at: sc.intake_at, closed_at: sc.closed_at,
        account: account ? { id: account.id, name: account.name } : null,
        technician_name: technicianName,
        _links: { self: `/api/v1/cases/${sc.id}`, account: `/api/v1/accounts/${sc.account_id}` },
      }));
    },
  },
  inventory: {
    label: "Inventory items",
    description: "Stocked spare parts/materials you hold -- quantity on hand, reorder level, unit cost.",
    relatedWorkcenter: "inventory",
    fields: INVENTORY_FIELDS,
    load: async (tenantId) => {
      const { data } = await createAdminSupabase().from("inventory_items").select("*").eq("tenant_id", tenantId).order("name");
      return (data ?? []).map((i) => ({
        id: i.id, sku: i.sku, name: i.name, description: i.description, category: i.category,
        uom: i.uom, qty_on_hand: i.qty_on_hand, reorder_level: i.reorder_level, unit_cost: i.unit_cost,
        supplier_id: i.supplier_id, status: i.status, custom_data: i.custom_data,
        _links: { self: `/api/v1/inventory/${i.id}` },
      }));
    },
  },
  site_expenses: {
    label: "Site expenses",
    description: "Cost claims recorded on site and approved by a project manager: project, date, amount, currency, vendor, status, ERP state. A key reaches them only by naming \"site_expenses\".",
    relatedWorkcenter: "site_expenses",
    fields: SITE_EXPENSE_FIELDS,
    // Header fields only: no photo, no AI reading, no person (who entered it is staff data) and no budget line figure. Internal cost.
    load: async (tenantId) => {
      const { data } = await createAdminSupabase()
        .from("site_expenses")
        .select("id, ref, project_id, status, expense_date, amount, currency, amount_project_ccy, vat_amount, vendor_text, invoice_ref, paid_by, document_state, erp_state, posted_amount, custom_data, created_at")
        .eq("tenant_id", tenantId)
        .order("created_at", { ascending: false })
        .limit(5000);
      return (data ?? []).map((r) => ({ ...r, _links: { self: `/api/v1/site-expenses/${r.id}` } }));
    },
  },
  site_receipts: {
    label: "Site receipts",
    description: "Deliveries confirmed on site: project, delivery note, outcome (complete, partial, rejected), received time, ERP state. Items are on /api/v1/site-receipts/:id. A key reaches them only by naming \"site_receipts\".",
    relatedWorkcenter: "site_receipts",
    fields: SITE_RECEIPT_FIELDS,
    // Header fields only: no photo, signature or person. Items are on the detail endpoint.
    load: async (tenantId) => {
      const { data } = await createAdminSupabase()
        .from("site_receipts")
        .select("id, ref, project_id, status, outcome, received_at, delivery_note_ref, handed_by, vehicle, erp_state, custom_data, created_at")
        .eq("tenant_id", tenantId)
        .order("received_at", { ascending: false })
        .limit(5000);
      return (data ?? []).map((r) => ({ ...r, _links: { self: `/api/v1/site-receipts/${r.id}` } }));
    },
  },
  quality_checks: {
    label: "Quality checks",
    description: "Quality checks: template, stage, status (draft, in_review, done, cancelled), result, date, project and customer inspection state. Pieces are on /api/v1/quality-checks/:id. A key reaches them only by naming \"quality_checks\".",
    relatedWorkcenter: "quality",
    fields: QUALITY_CHECK_FIELDS,
    // Header fields only. No answers, no person.
    load: async (tenantId) => {
      const { data } = await createAdminSupabase()
        .from("quality_checks")
        .select("id, ref, template_name, stage, status, outcome, check_date, project_id, project_label, place_label, source_ref, rfi_status, custom_data, created_at")
        .eq("tenant_id", tenantId)
        .order("created_at", { ascending: false })
        .limit(5000);
      return (data ?? []).map((r) => ({ ...r, _links: { self: `/api/v1/quality-checks/${r.id}` } }));
    },
  },
  quality_ncrs: {
    label: "NCRs",
    description: "Non-conformance reports: status, who it is raised against, cause, disposition, hold and target dates. A key reaches them only by naming \"quality_ncrs\".",
    relatedWorkcenter: "quality",
    fields: QUALITY_NCR_FIELDS,
    // Header fields only. No answers, no person, and NO cost_amount or cost_note: what a defect cost is internal, deliberately absent from every API.
    load: async (tenantId) => {
      const { data } = await createAdminSupabase()
        .from("quality_ncrs")
        .select("id, ref, title, status, against_dept, cause, disposition, hold, project_id, project_label, correction_target, corrective_target, closed_at, custom_data, created_at")
        .eq("tenant_id", tenantId)
        .order("created_at", { ascending: false })
        .limit(5000);
      return (data ?? []).map((r) => ({ ...r, _links: { self: `/api/v1/quality-ncrs/${r.id}` } }));
    },
  },
  quality_tests: {
    label: "Test samples",
    description: "Concrete test samples: mix, cast date, required strength and status (open, passed, failed, cancelled). Results are on /api/v1/quality-tests/:id. A key reaches them only by naming \"quality_tests\".",
    relatedWorkcenter: "quality",
    fields: QUALITY_TEST_FIELDS,
    // Header fields only. No answers, no person.
    load: async (tenantId) => {
      const { data } = await createAdminSupabase()
        .from("quality_test_samples")
        .select("id, ref, mix_ref, cast_date, specimen, required_mpa, status, project_id, project_label, custom_data, created_at")
        .eq("tenant_id", tenantId)
        .order("created_at", { ascending: false })
        .limit(5000);
      return (data ?? []).map((r) => ({ ...r, _links: { self: `/api/v1/quality-tests/${r.id}` } }));
    },
  },
  products: {
    label: "Products (sellable catalog)",
    description: "The catalog of products/services you sell -- list price, category, tax rate.",
    relatedWorkcenter: "products",
    fields: PRODUCT_FIELDS,
    load: async (tenantId) => {
      // cost_price is INTERNAL (margin data) and deliberately not selected --
      // no API consumer, whatever its scope, receives it. The same goes for
      // supplier_id (0132): who supplies a product is commercially sensitive,
      // so it is deliberately absent here, from PRODUCT_FIELDS, from
      // /api/v1/products and from the MCP tools. productApiExposure.test.ts
      // fails the build if it ever appears. item_type (0133) is not sensitive and
      // is exposed as its stable KEY. BOM components (a product's child lines) are
      // internal structure and cost, deliberately not exposed anywhere here.
      const { data } = await createAdminSupabase()
        .from("products")
        .select("id, ref, sku, name, description, category, sub_category, item_type, uom, list_price, qty_breaks, tax_percent, status, custom_data")
        .eq("tenant_id", tenantId)
        .order("name");
      return (data ?? []).map((p) => ({
        ...p,
        _links: { self: `/api/v1/products/${p.id}` },
      }));
    },
  },
  // Drawing register (0255): the header and the RELEASED revision only. File path, fingerprint, ACC ids, drafts, reviews and who signed are internal
  // and deliberately not here (src/lib/drawings/apiRows.ts). Explicit-scope only (project IP): a wildcard key does not reach it.
  drawings: {
    label: "Drawings (released)",
    description: "Engineering drawings with their number and the released revision: type, revision label, release date and where each is filed.",
    relatedWorkcenter: "drawing_register",
    fields: DRAWING_API_FIELDS,
    load: (tenantId) => loadDrawingsForApi(createAdminSupabase(), tenantId),
  },
  opportunities: {
    label: "Deals (pipeline)",
    description: "Sales opportunities: a pursuit with a customer -- stage, outcome, amount (latest quote or its lines), probability, expected close.",
    relatedWorkcenter: "pipeline",
    fields: OPPORTUNITY_FIELDS,
    load: async (tenantId) => {
      // team and probability_override_reason are internal (who knows the
      // customer, why a rep overrode the number) -- deliberately not selected.
      const { data } = await createAdminSupabase()
        .from("opportunities")
        .select("id, ref, title, description, account_id, contact_id, stage, outcome, loss_reason, amount, currency, probability, expected_close, owner_id, source, competitor, custom_data, created_at, updated_at, closed_at, accounts(name)")
        .eq("tenant_id", tenantId)
        .order("updated_at", { ascending: false });
      return (data ?? []).map((o) => {
        const acc = Array.isArray(o.accounts) ? o.accounts[0] : o.accounts;
        const { accounts: _a, ...rest } = o as Record<string, unknown> & { accounts?: unknown };
        return { ...rest, account_name: (acc as { name?: string } | null)?.name ?? null, _links: { self: `/api/v1/opportunities/${o.id}`, account: `/api/v1/accounts/${o.account_id}` } };
      });
    },
  },
  tenders: {
    label: "Tenders (GCC tender deals)",
    description: "Tender deals: tender number, issuer, portal, bid end date, bid guarantee, change requests, the go / no-go decision, and the deal's tender stage, outcome and amount.",
    relatedWorkcenter: "pipeline",
    fields: TENDER_FIELDS,
    load: async (tenantId) => {
      // Tender block + its deal, tenant-scoped on both sides. Deliberately not selected: decision_reason (the internal
      // reasoning behind a no-go), decided_by, source_email_id (a private e-mail), custom_data and reminders_sent.
      const admin = createAdminSupabase();
      const { data: tenders } = await admin
        .from("opportunity_tenders")
        .select("opportunity_id, tender_no, issuer_name, portal, closing_at, bid_bond_amount, bid_bond_currency, bid_bond_expiry, addenda_count, decision, decided_at")
        .eq("tenant_id", tenantId);
      const rows = tenders ?? [];
      if (rows.length === 0) return [];
      const { data: deals } = await admin
        .from("opportunities")
        .select("id, ref, title, stage, outcome, amount, expected_close, created_at, accounts(name)")
        .eq("tenant_id", tenantId)
        .in("id", rows.map((r) => r.opportunity_id as string));
      const byId = new Map((deals ?? []).map((d) => [d.id as string, d]));
      return rows.flatMap((r) => {
        const d = byId.get(r.opportunity_id as string);
        if (!d) return [];
        const acc = Array.isArray(d.accounts) ? d.accounts[0] : d.accounts;
        const { opportunity_id: _o, ...tender } = r;
        return [{
          id: d.id, ref: d.ref, title: d.title, account_name: (acc as { name?: string } | null)?.name ?? null,
          stage: d.stage, outcome: d.outcome, amount: d.amount, expected_close: d.expected_close, created_at: d.created_at,
          ...tender, _links: { deal: `/api/v1/opportunities/${d.id}` },
        }];
      });
    },
  },
  contract_projects: {
    label: "Contract projects",
    description: "Contract projects made from won tenders or accepted quotes: status, source type (tender, standard_quote, quotation, estimate, manual), customer, contract value, the budget total and planned margin of the approved (else draft) budget, planned end.",
    relatedWorkcenter: "contract_projects",
    fields: CONTRACT_PROJECT_FIELDS,
    // Header fields and totals ONLY. The budget lines (unit costs, cost codes, reserve), the revisions' reasons and the approvals are
    // internal cost and are deliberately not selected here; a key reaches this source only by naming "contract_projects".
    load: async (tenantId) => {
      const { listProjects } = await import("@/lib/contractProjects/list");
      const out = await listProjects(createAdminSupabase(), tenantId, { pageSize: 100, page: 1 });
      const rows: Record<string, unknown>[] = [...out.rows];
      for (let page = 2; page <= Math.ceil(out.total / 100); page++) rows.push(...(await listProjects(createAdminSupabase(), tenantId, { pageSize: 100, page })).rows);
      return rows;
    },
  },
  rfqs: {
    label: "RFQs (supplier requests for quotation)",
    description: "Requests for quotation sent to suppliers when no cost or price could be found -- status, what they were raised from, reply deadline. Supplier prices are on /api/v1/rfqs/:id only.",
    relatedWorkcenter: "rfqs",
    fields: RFQ_FIELDS,
    load: async (tenantId) => {
      // Header only. notes_internal is the buyer's and never selected;
      // supplier prices live on the detail endpoint.
      const { data } = await createAdminSupabase()
        .from("rfqs")
        .select("id, ref, title, status, origin_type, origin_id, origin_label, respond_by, required_by, delivery_terms, currency, custom_data, created_at, updated_at")
        .eq("tenant_id", tenantId)
        .order("created_at", { ascending: false });
      return (data ?? []).map((r) => ({ ...r, _links: { self: `/api/v1/rfqs/${r.id}` } }));
    },
  },
  standard_quotes: {
    label: "Standard quotes",
    description: "Standard Quotes (separate from Quotations): status, value, validity, header discount/tax/shipping and the customer. Lines are on /api/v1/standard-quotes/:id.",
    relatedWorkcenter: "standard_quotes",
    fields: STANDARD_QUOTE_FIELDS,
    // Header only. The guardrail margin on lines (pricing_flags), the supplier-request link, notes,
    // the template and the contact's details are deliberately not selected: see standardQuoteRows.ts.
    load: loadStandardQuotesForApi,
  },
  sales_orders: {
    label: "Sales orders",
    description: "Sales orders made from accepted quotes and won deals: status, customer, type, pricing mode, totals, requested and expected delivery. Lines are on /api/v1/sales-orders/:id.",
    relatedWorkcenter: "sales_orders",
    fields: SALES_ORDER_FIELDS,
    // Header only. The creator and owner, the cancellation note, a party's contact details and the order type's template
    // are deliberately not selected: see salesOrderRows.ts.
    load: loadSalesOrdersForApi,
  },
  abm_programs: {
    label: "ABM programs (account-based marketing)",
    description: "Account-based marketing programs: a goal, a time window, a status and how many companies are targeted. Companies and their progress: abm_targets.",
    relatedWorkcenter: "abm",
    fields: ABM_PROGRAM_FIELDS,
    load: async (tenantId) => {
      const admin = createAdminSupabase();
      const { data, error } = await admin
        .from("abm_programs")
        .select("id, ref, name, kind, goal, goal_metric, goal_target, starts_on, ends_on, status, default_tier, owner_user_id, custom_data, created_at, updated_at")
        .eq("tenant_id", tenantId)
        .order("created_at", { ascending: false });
      if (error) return []; // migration 0180 pending: nothing to show yet
      const counts = new Map<string, number>();
      const { data: t } = await admin.from("abm_target_accounts").select("program_id").eq("tenant_id", tenantId).limit(20000);
      for (const r of (t ?? []) as { program_id: string }[]) counts.set(r.program_id, (counts.get(r.program_id) ?? 0) + 1);
      return (data ?? []).map((p) => ({ ...p, targets_count: counts.get(p.id as string) ?? 0, _links: { self: `/api/v1/abm-programs/${p.id}`, targets: `/api/v1/abm-programs/${p.id}/targets` } }));
    },
  },
  abm_targets: {
    label: "ABM target accounts (a company in a program)",
    description: "One company inside one ABM program: tier, progress (planned, reached, engaged, in talks, deal open, won, lost, dropped), next step and linked deal. Buying-group roles are on /api/v1/abm-targets/:id.",
    relatedWorkcenter: "abm",
    fields: ABM_TARGET_FIELDS,
    load: async (tenantId) => {
      // Internal and deliberately NOT selected: notes (a rep's private note), dropped_reason and
      // progress_reason (free text that can name people). Buying-group people are on the detail endpoint, by id and role only.
      const admin = createAdminSupabase();
      const { data, error } = await admin
        .from("abm_target_accounts")
        .select("id, program_id, account_id, tier, progress, progress_source, progress_changed_at, owner_user_id, next_step, next_step_due, opportunity_id, custom_data, created_at, updated_at")
        .eq("tenant_id", tenantId)
        .order("created_at", { ascending: false })
        .limit(10000);
      if (error) return [];
      const rows = data ?? [];
      const programIds = [...new Set(rows.map((r) => r.program_id as string))];
      const accountIds = [...new Set(rows.map((r) => r.account_id as string))];
      const programs = new Map<string, { ref: string | null; name: string }>();
      const accounts = new Map<string, string>();
      for (let i = 0; i < programIds.length; i += 150) {
        const { data: p } = await admin.from("abm_programs").select("id, ref, name").eq("tenant_id", tenantId).in("id", programIds.slice(i, i + 150));
        for (const r of (p ?? []) as { id: string; ref: string | null; name: string }[]) programs.set(r.id, { ref: r.ref, name: r.name });
      }
      for (let i = 0; i < accountIds.length; i += 150) {
        const { data: a } = await admin.from("accounts").select("id, name").eq("tenant_id", tenantId).in("id", accountIds.slice(i, i + 150));
        for (const r of (a ?? []) as { id: string; name: string }[]) accounts.set(r.id, r.name);
      }
      const people = new Map<string, number>();
      const { data: m } = await admin.from("abm_buying_group_members").select("target_account_id").eq("tenant_id", tenantId).limit(50000);
      for (const r of (m ?? []) as { target_account_id: string }[]) people.set(r.target_account_id, (people.get(r.target_account_id) ?? 0) + 1);
      return rows.map((r) => ({
        ...r,
        program_ref: programs.get(r.program_id as string)?.ref ?? null,
        program_name: programs.get(r.program_id as string)?.name ?? null,
        account: { id: r.account_id, name: accounts.get(r.account_id as string) ?? null },
        people_count: people.get(r.id as string) ?? 0,
        _links: { self: `/api/v1/abm-targets/${r.id}`, program: `/api/v1/abm-programs/${r.program_id}`, account: `/api/v1/accounts/${r.account_id}` },
      }));
    },
  },
  estimates: {
    label: "Estimates (project estimates)",
    description: "Project estimates built from a template: status, customer, template and the price quoted to the customer before and after tax. Costs, margin, the bill of materials and the model are internal and not available here.",
    relatedWorkcenter: "estimates",
    fields: ESTIMATE_FIELDS,
    load: loadEstimatesForApi,
  },
  tender_boq_lines: {
    label: "Tender BOQ lines",
    description: "One row per line of a tender's Bill of quantities: item number, cost code, description (the line name), details, the client's other columns, unit, quantity, our unit rate and amount, the rate's source and status. No cost or markup.",
    relatedWorkcenter: "pipeline",
    fields: TENDER_BOQ_LINE_FIELDS,
    // Asked with the "tenders" scope, never the wildcard (api/v1/ask). Cost, markup and the price reference (it names the supplier)
    // are internal and are not selected by the shared loader: see apiRows.ts.
    load: async (tenantId) => {
      const admin = createAdminSupabase();
      const { rows: tenders } = await listTenders(admin, tenantId);
      if (tenders.length === 0) return [];
      const [deals, ctx] = await Promise.all([fetchAllRows<{ id: string; ref: string | null }>(admin, "opportunities", "id, ref", tenantId), boqApiContext(admin, tenantId)]);
      const refById = new Map(deals.map((d) => [d.id, d.ref]));
      const out: Record<string, unknown>[] = [];
      for (let i = 0; i < tenders.length; i += 10) {
        const loaded = await Promise.all(tenders.slice(i, i + 10).map((t) => loadBoqRowsForApi(admin, tenantId, t.opportunity_id, { ctx, tender: { ref: refById.get(t.opportunity_id) ?? null, tender_no: t.tender_no } })));
        for (const { rows } of loaded) out.push(...rows.map((r) => ({ ...r, _links: { tender: `/api/v1/tenders/${String(r.tender_id)}` } })));
      }
      return out;
    },
  },
  project_elements: {
    label: "Contract project elements",
    description: "One row per element of a contract project: building code, element type, element code, the client's (contracted) quantity, the model's quantity, the quantity the budget carries and which one it uses. No cost, unit cost or margin.",
    relatedWorkcenter: "contract_projects",
    fields: PROJECT_ELEMENT_FIELDS,
    // Asked with the "contract_projects" scope, never the wildcard (api/v1/ask). Only the Buildings add-on has any rows. Cost is internal and is not selected by
    // the shared loader: see elements/apiRows.ts.
    load: async (tenantId) => {
      const admin = createAdminSupabase();
      const { data: on } = await admin.from("tenants").select("features").eq("id", tenantId).maybeSingle();
      const features = (on?.features ?? {}) as { contract_projects?: boolean; contract_buildings?: boolean };
      if (features.contract_projects !== true || features.contract_buildings !== true) return [];
      const projects = await fetchAllRows<{ id: string; ref: string | null }>(admin, "contract_projects", "id, ref", tenantId);
      const out: Record<string, unknown>[] = [];
      for (let i = 0; i < projects.length; i += 10) {
        const loaded = await Promise.all(projects.slice(i, i + 10).map((p) => loadProjectElementRows(admin, tenantId, p.id, p.ref)));
        for (const rows of loaded) out.push(...rows.map((r) => ({ ...r, _links: { project: `/api/v1/contract-projects/${r.project_id}/elements` } })));
      }
      return out;
    },
  },
  erp_production_orders: {
    label: "ERP production orders",
    description: "Production orders copied from the ERP (read only): order, project, item, status, quantity, remaining quantity, due date, and whether it is late. Only live orders. No cost or price.",
    relatedWorkcenter: "contract_projects",
    fields: ERP_PRODUCTION_ORDER_FIELDS,
    // Asked with the "contract_projects" scope, never the wildcard (api/v1/ask). Empty unless the workspace has the erp_insights module.
    load: (tenantId) => loadErpProductionOrders(createAdminSupabase(), tenantId),
  },
  erp_item_requirements: {
    label: "ERP item requirements",
    description: "Item requirements of a project copied from the ERP (read only): item, quantity, requested and shipping dates, and whether a production order covers it and its status. No cost or price.",
    relatedWorkcenter: "contract_projects",
    fields: ERP_ITEM_REQUIREMENT_FIELDS,
    load: (tenantId) => loadErpItemRequirements(createAdminSupabase(), tenantId),
  },
  projects: {
    label: "Projects (workforce, project costing)",
    description: "What worked hours are attributed to. Sub-projects are rows too: level 0 is a project, 1-3 sit beneath it via parent_id. Hours for a period: /api/v1/projects/:id/hours.",
    relatedWorkcenter: "wfm",
    fields: PROJECT_FIELDS,
    load: async (tenantId) => {
      const { data } = await createAdminSupabase()
        .from("wfm_projects")
        .select("id, ref, name, code, parent_id, account_id, status, start_date, end_date, budget_hours, bill_rate, custom_data, created_at, updated_at")
        .eq("tenant_id", tenantId)
        .order("ref");
      const rows = data ?? [];
      // Level is depth in the tree, derived here so the API never has to be
      // told what a stored column would have to be kept in step with.
      const parentOf = new Map(rows.map((p) => [p.id as string, (p.parent_id as string | null) ?? null]));
      const level = (id: string) => {
        let d = 0, cur = parentOf.get(id) ?? null;
        const seen = new Set<string>([id]);
        while (cur && !seen.has(cur)) { seen.add(cur); d++; cur = parentOf.get(cur) ?? null; }
        return d;
      };
      return rows.map((p) => ({
        ...p,
        level: level(p.id as string),
        _links: {
          self: `/api/v1/projects/${p.id}`,
          hours: `/api/v1/projects/${p.id}/hours?from=YYYY-MM-DD&to=YYYY-MM-DD`,
        },
      }));
    },
  },
  project_hours: {
    label: "Project hours (workforce, project costing)",
    description: "Worked hours attributed to projects, ONE ROW PER WORK SESSION over the last 12 months: date, project (and its top-level project, level, account), the person, minutes/hours, the bill rate that applies and the billable amount, whether it has been invoiced, and whether it was assigned to a project at all (project.name is \"Unassigned\" when not). Use for: hours by project/account/person/month, billable value, unbilled or unassigned hours, who worked on what.",
    relatedWorkcenter: "wfm",
    fields: PROJECT_HOURS_FIELDS,
    load: loadProjectHoursRows,
  },
  employees: {
    label: "Employees",
    description: "Your staff/workforce -- department, designation, employment type, status.",
    relatedWorkcenter: "employees",
    fields: EMPLOYEE_FIELDS,
    load: async (tenantId) => {
      const { data } = await createAdminSupabase()
        .from("employees").select("*").eq("tenant_id", tenantId).order("employee_code");
      return (data ?? []).map((e) => ({
        id: e.id, employee_code: e.employee_code,
        first_name: e.first_name, last_name: e.last_name,
        email: e.email, phone: e.phone,
        department: e.department, designation: e.designation,
        status: e.status, employment_type: e.employment_type, wfm_role: e.wfm_role,
        valid_from: e.valid_from, valid_to: e.valid_to, created_at: e.created_at,
        custom_data: e.custom_data,
        _links: { self: `/api/v1/employees/${e.id}` },
      }));
    },
  },
  invoices: {
    label: "Invoices",
    description: "Billed amounts to customers -- issued/due dates, total, amount paid, status.",
    relatedWorkcenter: "invoices",
    fields: INVOICE_FIELDS,
    load: async (tenantId) => {
      const supabase = createAdminSupabase();
      const { data } = await supabase.from("invoices").select("*").eq("tenant_id", tenantId).order("created_at", { ascending: false });
      const accountIds = [...new Set((data ?? []).map((inv) => inv.account_id))];
      const { data: accounts } = accountIds.length
        ? await supabase.from("accounts").select("id, name").in("id", accountIds)
        : { data: [] };
      const nameById = new Map((accounts ?? []).map((a) => [a.id, a.name]));
      const einvoice = await loadEinvoiceSummaries(supabase, tenantId, data ?? []);
      return (data ?? []).map((inv) => ({
        id: inv.id, ref: inv.ref, status: inv.status,
        account: { id: inv.account_id, name: nameById.get(inv.account_id) ?? null },
        quote_id: inv.quote_id, work_order_id: inv.work_order_id, due_date: inv.due_date,
        total: inv.total, paid_amount: inv.paid_amount, issued_at: inv.issued_at,
        ...(einvoice ? einvoice.get(inv.id) ?? {} : {}),
        _links: { self: `/api/v1/invoices/${inv.id}` },
      }));
    },
  },
  "purchase-orders": {
    label: "Purchase orders",
    description: "Orders placed WITH your suppliers -- what you're buying, status, expected delivery.",
    relatedWorkcenter: "purchase_orders",
    fields: PO_FIELDS,
    load: async (tenantId) => {
      const supabase = createAdminSupabase();
      const { data } = await supabase.from("purchase_orders").select("*").eq("tenant_id", tenantId).order("created_at", { ascending: false });
      const supplierIds = [...new Set((data ?? []).map((p) => p.supplier_id))];
      const { data: suppliers } = supplierIds.length
        ? await supabase.from("suppliers").select("id, name").in("id", supplierIds)
        : { data: [] };
      const nameById = new Map((suppliers ?? []).map((s) => [s.id, s.name]));
      return (data ?? []).map((po) => ({
        id: po.id, ref: po.ref, status: po.status,
        supplier: { id: po.supplier_id, name: nameById.get(po.supplier_id) ?? null },
        quote_id: po.quote_id, case_id: po.case_id, order_date: po.order_date,
        expected_date: po.expected_date, total: po.total, created_at: po.created_at,
        delivery_terms: po.delivery_terms ?? null, payment_terms: po.payment_terms ?? null, delivery_period: po.delivery_period ?? null,
        currency: po.currency ?? null, discount: po.discount ?? null, other_charges: po.other_charges ?? null, tax_amount: po.tax_amount ?? null,
        _links: { self: `/api/v1/purchase-orders/${po.id}` },
      }));
    },
  },
  contacts: {
    label: "Contacts",
    description: "People at customer accounts -- name, role, department, which account they belong to. (Phone/email are encrypted and not queryable.)",
    relatedWorkcenter: "contacts",
    fields: CONTACT_FIELDS,
    load: async (tenantId) => {
      const supabase = createAdminSupabase();
      const [{ data: contacts }, { data: accounts }] = await Promise.all([
        supabase.from("contacts").select("id, ref, name, role, department, city, state, account_id").eq("tenant_id", tenantId).order("name"),
        supabase.from("accounts").select("id, name").eq("tenant_id", tenantId),
      ]);
      const nameById = new Map((accounts ?? []).map((a) => [a.id, a.name]));
      return (contacts ?? []).map((ct) => ({
        id: ct.id, ref: ct.ref ?? null, name: ct.name, role: ct.role, department: ct.department,
        city: ct.city, state: ct.state,
        account: { id: ct.account_id, name: nameById.get(ct.account_id) ?? null },
        _links: { self: `/contacts/${ct.id}` },
      }));
    },
  },
  assets: {
    label: "Assets (customer equipment)",
    description: "Motors, transformers, pumps, panels -- customer-owned equipment under service, plus company loaner stock. Make, model, rating, owning account.",
    relatedWorkcenter: "assets",
    fields: ASSET_FIELDS,
    load: async (tenantId) => {
      const supabase = createAdminSupabase();
      const [{ data: assets }, { data: accounts }] = await Promise.all([
        supabase.from("assets").select("id, ref, name, kind, make, model, rating, serial, is_loaner, loaner_status, account_id").eq("tenant_id", tenantId).order("name"),
        supabase.from("accounts").select("id, name").eq("tenant_id", tenantId),
      ]);
      const nameById = new Map((accounts ?? []).map((a) => [a.id, a.name]));
      return (assets ?? []).map((a) => ({
        id: a.id, ref: a.ref ?? null, name: a.name, kind: a.kind, make: a.make, model: a.model,
        rating: a.rating, serial: a.serial, is_loaner: a.is_loaner, loaner_status: a.loaner_status,
        account: a.account_id ? { id: a.account_id, name: nameById.get(a.account_id) ?? null } : null,
        _links: { self: `/assets/${a.id}` },
      }));
    },
  },
  suppliers: {
    label: "Suppliers",
    description: "Vendors and subcontractors you buy from -- type, city, active/inactive.",
    relatedWorkcenter: "suppliers",
    fields: SUPPLIER_FIELDS,
    load: async (tenantId) => {
      const { data } = await createAdminSupabase()
        .from("suppliers")
        .select("id, ref, name, type, city, status, phone, email, created_at")
        .eq("tenant_id", tenantId)
        .order("name");
      return (data ?? []).map((s) => ({
        id: s.id, ref: s.ref ?? null, name: s.name, type: s.type, city: s.city,
        status: s.status, phone: s.phone, email: s.email, created_at: s.created_at,
        _links: { self: `/suppliers/${s.id}` },
      }));
    },
  },
  "work-orders": {
    label: "Work orders",
    description: "Field/workshop jobs -- status, schedule date, technician, account, the asset being worked on.",
    relatedWorkcenter: "work_orders",
    fields: WORK_ORDER_FIELDS,
    load: async (tenantId) => {
      const { data } = await createAdminSupabase()
        .from("work_orders")
        .select("id, ref, status, auth_kind, scheduled_for, accounts(id, name), assets(name), technicians(name), service_cases(ref)")
        .eq("tenant_id", tenantId)
        .order("scheduled_for", { ascending: false });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return (data ?? []).map((w: any) => {
        const acc = Array.isArray(w.accounts) ? w.accounts[0] : w.accounts;
        const asset = Array.isArray(w.assets) ? w.assets[0] : w.assets;
        const tech = Array.isArray(w.technicians) ? w.technicians[0] : w.technicians;
        const sc = Array.isArray(w.service_cases) ? w.service_cases[0] : w.service_cases;
        return {
          id: w.id, ref: w.ref, status: w.status, auth_kind: w.auth_kind ?? "quote",
          scheduled_for: w.scheduled_for,
          account: acc ? { id: acc.id, name: acc.name } : null,
          asset_name: asset?.name ?? null,
          technician_name: tech?.name ?? null,
          case_ref: sc?.ref ?? null,
          _links: { self: `/work-orders/${w.id}` },
        };
      });
    },
  },
  leads: {
    label: "Leads",
    description: "Sales leads in the marketing funnel -- source (referral/AMC/direct/campaign), status, which account.",
    relatedWorkcenter: "leads",
    fields: LEAD_FIELDS,
    load: async (tenantId) => {
      const supabase = createAdminSupabase();
      const [{ data: leads }, { data: accounts }] = await Promise.all([
        supabase.from("leads").select("id, title, source, status, created_at, account_id").eq("tenant_id", tenantId).order("created_at", { ascending: false }),
        supabase.from("accounts").select("id, name").eq("tenant_id", tenantId),
      ]);
      const nameById = new Map((accounts ?? []).map((a) => [a.id, a.name]));
      return (leads ?? []).map((l) => ({
        id: l.id, title: l.title, source: l.source, status: l.status, created_at: l.created_at,
        account: { id: l.account_id, name: nameById.get(l.account_id) ?? null },
        _links: { self: `/leads` },
      }));
    },
  },
};
