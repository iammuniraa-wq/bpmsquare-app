import type { TenantFeatures } from "@/lib/constants";
import type { ImportObjectId, ObjectSpec } from "./types";

// The Data Workbench catalog: the ONE place that says where an object sits in the picker, which modes it has, what a
// person may type to find it and the single sentence worth knowing before using it (docs/design/data-workbench-redesign.md
// section 3). Client-safe on purpose: no server-only import, no database, no import of objectFeatures.ts (the page passes
// the module resolver in). Label, icon, description and dependsOn stay with the specs; the module that owns an object
// stays in OBJECT_FEATURE. Adding an object is one entry here and no screen code (bpmsquarecore 3b, point 4).

export type DwGroupId = "master" | "sales" | "service" | "marketing" | "workforce" | "people" | "logistics" | "finance";

/** Picker order. A group with no owned object is not drawn. */
export const DW_GROUPS: { id: DwGroupId; label: string }[] = [
  { id: "master", label: "Master data" },
  { id: "sales", label: "Sales" },
  { id: "service", label: "Service" },
  { id: "logistics", label: "Logistics" },
  { id: "finance", label: "Finance" },
  { id: "marketing", label: "Marketing" },
  { id: "workforce", label: "Workforce" },
  { id: "people", label: "People" },
];

export type DwMode = "import" | "export" | "update";
export const DW_MODES: DwMode[] = ["import", "export", "update"];

export type DwCatalogEntry = {
  /**
   * The object's default name, for the places that cannot read a spec: the assistant's navigation list ships in the client
   * bundle and the specs do not. catalog.test.ts holds it equal to the label OBJECT_META and the static specs carry.
   */
  label: string;
  group: DwGroupId;
  /** Lines nest under this object in the picker. Same group, and the parent must not itself have a parent. */
  parent?: ImportObjectId;
  /** Exactly the modes that have a route folder under src/app/api/{mode}/{id}; catalog.test.ts enforces it. */
  modes: readonly DwMode[];
  /** Picker search and assistant aliases, beyond the label. */
  keywords: readonly string[];
  /** Module flags the object needs on top of featureForObject(id). */
  alsoNeeds?: readonly (keyof TenantFeatures)[];
  /** The one thing to know before using it, behind the "i" on the object header. At most 160 characters. */
  note?: string;
  /** Why a mode is off, behind the "i" next to the greyed tab. At most 160 characters. */
  modeNote?: Partial<Record<DwMode, string>>;
};

const ALL: readonly DwMode[] = ["import", "export", "update"];

export const DW_CATALOG: Record<ImportObjectId, DwCatalogEntry> = {
  // ── Master data ──
  accounts: { label: "Accounts", group: "master", modes: ALL, keywords: ["companies", "customers", "organisations"] },
  contacts: { label: "Contacts", group: "master", modes: ALL, keywords: ["people", "persons"] },
  assets: { label: "Assets", group: "master", modes: ALL, keywords: ["equipment", "motors", "machines"] },
  suppliers: { label: "Suppliers", group: "master", modes: ALL, keywords: ["vendors", "subcontractors"] },
  products: { label: "Products", group: "master", modes: ALL, keywords: ["catalog", "sku", "items"] },
  product_bom_lines: {
    label: "BOM components", group: "master", parent: "products", modes: ALL, keywords: ["kit", "bill of materials", "components"],
    note: "Adds components to a BOM or kit product that already exists, or corrects quantity, unit, scrap and kind on lines already there.",
  },
  inventory: { label: "Inventory", group: "master", modes: ALL, keywords: ["stock", "spares", "parts"] },

  // ── Sales ──
  opportunities: {
    label: "Deals (pipeline)", group: "sales", modes: ALL, keywords: ["opportunities", "pipeline", "tenders", "deals"],
    note: "A pursuit with a customer, its stage and expected close. Amount and probability are computed, not imported.",
  },
  tender_boq_lines: {
    label: "Tender BOQ lines", group: "sales", parent: "opportunities", modes: ALL, keywords: ["bill of quantities", "boq", "tender lines"], alsoNeeds: ["pipeline"],
    note: "Adds or revises lines of an existing tender by item number. A line is never removed, whatever the file leaves out.",
  },
  tender_wbs_items: {
    label: "Tender WBS items", group: "sales", parent: "opportunities", modes: ALL, keywords: ["wbs", "work breakdown", "work breakdown structure", "tender wbs"], alsoNeeds: ["pipeline"],
    note: "Adds items to an existing tender's WBS or edits them. Which BOQ lines sit in an item is the WBS code on Tender BOQ lines.",
  },
  rfqs: {
    label: "RFQs", group: "sales", modes: ["export", "update"], keywords: ["request for quotation", "suppliers", "rfq"],
    note: "Export with real IDs, then update header fields in bulk.",
    modeNote: { import: "An RFQ is raised from a record or the RFQ screen, with its lines and suppliers. A file cannot carry that." },
  },
  estimates: {
    label: "Estimates", group: "sales", modes: ALL, keywords: ["estimator", "project cost"],
    note: "Header fields only. Import makes a draft from a template name; lines, quantities and costs come from the estimator.",
  },
  quotes: {
    label: "Quotes", group: "sales", modes: ALL, keywords: ["quotations", "offers"],
    note: "Import creates a quote with its lines in one file, one row per line. To add lines to a quote that already exists, use Quote Lines.",
  },
  quote_lines: {
    label: "Quote Lines", group: "sales", parent: "quotes", modes: ALL, keywords: ["line items"],
    note: "Only adds lines to a quote that already exists. To create a new quote, use Quotes: its file carries the header and the lines.",
  },
  standard_quotes: {
    label: "Standard Quotes", group: "sales", modes: ALL, keywords: ["sq", "quotations"],
    note: "Creates draft quotes without lines. Export them to see each Quote ID, then add the lines with Standard Quote Lines.",
  },
  standard_quote_lines: {
    label: "Standard Quote Lines", group: "sales", parent: "standard_quotes", modes: ALL, keywords: ["line items"],
    note: "Only adds lines to a draft standard quote that already exists, found by its Quote ID.",
  },
  sales_orders: {
    label: "Sales Orders", group: "sales", modes: ALL, keywords: ["orders", "so"],
    note: "Creates draft orders without lines. Export them to see each Order ID, then add the lines with Sales Order Lines.",
  },
  sales_order_lines: {
    label: "Sales Order Lines", group: "sales", parent: "sales_orders", modes: ALL, keywords: ["line items"],
    note: "Only adds lines to a draft sales order that already exists, found by its Order ID.",
  },
  invoices: { label: "Invoices", group: "sales", modes: ALL, keywords: ["billing", "bills"] },
  purchase_orders: { label: "Purchase Orders", group: "sales", modes: ALL, keywords: ["po", "purchasing", "buying"] },

  // ── Service ──
  cases: { label: "Cases", group: "service", modes: ALL, keywords: ["tickets", "repairs", "service cases"] },
  work_orders: { label: "Work Orders", group: "service", modes: ALL, keywords: ["jobs", "field", "workshop"] },

  // ── Logistics ──
  warehouses: { label: "Warehouses", group: "logistics", modes: ALL, keywords: ["stores", "depots", "godown"], note: "Only a workspace admin can load warehouses." },
  warehouse_bins: { label: "Warehouse bins", group: "logistics", parent: "warehouses", modes: ALL, keywords: ["bins", "locations", "racks", "shelves"] },
  goods_receipts: {
    label: "Goods receipts", group: "logistics", modes: ["export", "update"], keywords: ["receiving", "grn"],
    modeNote: { import: "Receipts are created from purchase orders or in Logistics, then posted." },
  },
  deliveries: {
    label: "Deliveries", group: "logistics", modes: ["export", "update"], keywords: ["shipments", "dispatch", "delivery notes"],
    modeNote: { import: "Deliveries are created from sales orders or in Logistics, then shipped." },
  },
  stock_opening: {
    label: "Opening stock", group: "logistics", modes: ["import"], keywords: ["opening balance", "initial stock"],
    note: "Makes draft adjustments. Open each in Logistics and post it.",
    modeNote: { export: "What is on hand is exported with Stock on hand.", update: "A draft is edited on its own screen." },
  },
  stock_on_hand: {
    label: "Stock on hand", group: "logistics", modes: ["export"], keywords: ["balances", "inventory report"],
    modeNote: { import: "Quantities come from postings. Use Opening stock to start.", update: "Quantities change only by posting a document." },
  },
  stock_movements: {
    label: "Stock movements", group: "logistics", modes: ["export"], keywords: ["ledger", "history"],
    modeNote: { import: "Movements are written by posting documents.", update: "The ledger is never edited. A mistake is reversed." },
  },

  // ── Finance ──
  fin_accounts: {
    label: "Ledger accounts", group: "finance", modes: ALL, keywords: ["chart of accounts", "gl accounts", "main accounts", "coa"],
    note: "Code, type and control of an account cannot change once it is used. The parent heading is set on the account.",
  },
  fin_cost_centres: { label: "Cost centres", group: "finance", modes: ALL, keywords: ["departments", "dimensions", "profit centres"] },
  fin_opening_balances: {
    label: "Opening balances", group: "finance", modes: ["import"], keywords: ["opening trial balance", "take-on", "migration"],
    note: "Posts one balanced entry the day before go-live. Customer and supplier balances come in as open items instead.",
    modeNote: { export: "The entry is exported with the trial balance in Finance reports.", update: "The ledger is never edited. A mistake is reversed." },
  },
  fin_open_items_import: {
    label: "Open customer and supplier items", group: "finance", modes: ["import"], keywords: ["open invoices", "customer balances", "supplier balances", "take-on", "ageing"],
    note: "One open item per row, posted the day before go-live against opening balance equity.",
    modeNote: { export: "Open items are exported with the ageing in Finance reports.", update: "The ledger is never edited. A mistake is reversed." },
  },
  fin_payments: {
    label: "Receipts and payments", group: "finance", modes: ["export"], keywords: ["receipts", "payments", "collections"],
    modeNote: { import: "A payment is posted with its allocations in one step on its own screen.", update: "A posted payment is reversed, never edited." },
  },
  fin_journals: {
    label: "Journals", group: "finance", modes: ["import", "export"], keywords: ["vouchers", "journal entries", "gl journals"],
    note: "Makes drafts. Each is approved and posted on its own screen.",
    modeNote: { update: "A posted journal is corrected by reversal; a draft is edited on its own screen." },
  },
  supplier_bills: {
    label: "Supplier bills", group: "finance", modes: ["import", "export"], keywords: ["vendor invoices", "purchase invoices", "payables", "ap"],
    note: "Makes drafts with expense lines. Bills against a purchase order are made from the order.",
    modeNote: { update: "A posted bill is corrected by reversal or a supplier credit; a draft is edited on its own screen." },
  },
  fin_exchange_rates: {
    label: "Exchange rates", group: "finance", modes: ["import", "export"], keywords: ["fx rates", "currency rates", "conversion rates"],
    modeNote: { update: "Import the same currency and date again to replace a rate." },
  },

  // ── Marketing ──
  abm_programs: {
    label: "ABM programs", group: "marketing", modes: ALL, keywords: ["account based marketing", "abm"],
    note: "A goal, a window and an owner. Target lists and buying groups are their own objects.",
  },
  abm_targets: {
    label: "ABM target accounts", group: "marketing", parent: "abm_programs", modes: ALL, keywords: ["targets", "target accounts"],
    note: "One company in one program. Progress is set by rules or on the screen with a reason, never by a file.",
  },
  abm_members: {
    label: "ABM buying groups", group: "marketing", parent: "abm_programs", modes: ALL, keywords: ["buying group", "buying committee", "members"],
    note: "People and their role in a target account's buying group, for one program. Private notes are not included.",
  },
  consents: {
    label: "Consents", group: "marketing", modes: ["import", "export"], keywords: ["opt in", "gdpr", "pdpl", "permission"], alsoNeeds: ["marketing"],
    note: "Opt-ins and withdrawals, matched to existing contacts by email. A row never creates a contact and old answers are never edited.",
    modeNote: { update: "The consent ledger is append-only. An answer is changed by importing a new one." },
  },

  // ── Workforce ──
  wfm_projects: {
    label: "Projects (workforce)", group: "workforce", modes: ALL, keywords: ["project costing", "hours", "sub-projects"],
    note: "Projects and sub-projects that worked hours are attributed to. Import parents before children.",
  },

  // ── People ──
  employees: { label: "Employees", group: "people", modes: ALL, keywords: ["staff", "hr", "workforce"] },
  users: {
    label: "Users", group: "people", modes: ["import", "export"], keywords: ["logins", "team", "members", "invite"],
    modeNote: { update: "Access changes are made in Settings > People, never by a file." },
  },
};

/** What the page hands the client for each object the workspace owns: the built spec and its catalog entry. */
export type DwObject = { spec: ObjectSpec; catalog: DwCatalogEntry };

/** Every object, in catalog order: the order the picker lists them within a group. */
export const DW_OBJECT_IDS = Object.keys(DW_CATALOG) as ImportObjectId[];

export const dwGroupLabel = (id: DwGroupId): string => DW_GROUPS.find((g) => g.id === id)?.label ?? id;

/**
 * The objects a workspace may use: the module that owns the object (resolved by the caller, from OBJECT_FEATURE) plus
 * the extra flags the catalog names. `null` from the resolver means "ungated".
 */
export function ownedObjectIds(
  features: Partial<Record<keyof TenantFeatures, boolean | undefined>> | null | undefined,
  featureFor: (id: ImportObjectId) => keyof TenantFeatures | null,
): ImportObjectId[] {
  return DW_OBJECT_IDS.filter((id) => {
    const key = featureFor(id);
    const extra = DW_CATALOG[id].alsoNeeds ?? [];
    return (key === null || features?.[key] === true) && extra.every((k) => features?.[k] === true);
  });
}

/** The mode to land on when `mode` is not one the object has: the first one it supports. */
export function supportedMode(id: ImportObjectId, mode: string): DwMode {
  const modes = DW_CATALOG[id].modes;
  return (modes as readonly string[]).includes(mode) ? (mode as DwMode) : modes[0];
}
