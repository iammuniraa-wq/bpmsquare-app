// Global search -- object registry + result shape. Pure and dependency-free
// so it's safe to import from the client (the search bar's "search only in…"
// object picker) and the server (the query executor in lib/data/live.ts),
// same split as lib/marketingSegmentation.ts.

import type { WorkcenterKey, ViewableWorkcenters } from "./workcenters";

export type SearchObjectType =
  | "account" | "contact" | "asset" | "case" | "quote"
  | "work_order" | "purchase_order" | "invoice" | "inventory_item"
  | "supplier" | "lead" | "employee" | "product" | "project" | "opportunity" | "rfq" | "estimate" | "abm_program" | "standard_quote" | "sales_order" | "inbox_email" | "contract_project" | "buyout_package" | "project_element" | "drawing" | "site_receipt" | "quality_check" | "quality_ncr";

export type SearchObjectDef = {
  type: SearchObjectType;
  label: string;
  icon: string;
  /** Mirrors NavItem.featureKey (lib/constants.ts) -- if set, this object is
   * only searchable when the tenant has AT LEAST ONE of these features
   * enabled, same gate as the page it links to. Undefined = a core object
   * every tenant has. */
  featureKeys?: string[];
  /** Which workcenter grant(s) make this object visible to a member with
   * scoped Business Roles -- ANY listed workcenter with canView unlocks it.
   * Mirrors the page-level requireWorkcenterView gate on the object's own
   * list page, so search can never surface an object the sidebar (and its
   * pages) would deny. */
  workcenters: WorkcenterKey[];
};

/** Order here is the order results are grouped in when searching "All
 * objects". Adding a new searchable object means one entry here plus one
 * ObjectQuerySpec in lib/data/live.ts's globalSearchLive(). */
export const SEARCH_OBJECTS: SearchObjectDef[] = [
  // Core objects carry their 0067 module flag too -- without it a tenant
  // that never bought a module (e.g. WFM-only) still got its search scope.
  { type: "account", label: "Accounts", icon: "▣", featureKeys: ["accounts"], workcenters: ["accounts"] },
  { type: "contact", label: "Contacts", icon: "◉", featureKeys: ["contacts"], workcenters: ["contacts"] },
  { type: "case", label: "Cases", icon: "☎", featureKeys: ["cases"], workcenters: ["cases"] },
  { type: "quote", label: "Quotations", icon: "₹", featureKeys: ["quotations"], workcenters: ["quotations"] },
  { type: "standard_quote", label: "Standard Quotes", icon: "≡", featureKeys: ["standard_quotes"], workcenters: ["standard_quotes"] },
  { type: "sales_order", label: "Sales Orders", icon: "▣", featureKeys: ["sales_orders"], workcenters: ["sales_orders"] },
  { type: "work_order", label: "Work Orders", icon: "▦", featureKeys: ["work_orders"], workcenters: ["work_orders"] },
  { type: "invoice", label: "Invoices", icon: "▥", featureKeys: ["invoices"], workcenters: ["invoices"] },
  { type: "purchase_order", label: "Purchase Orders", icon: "▤", featureKeys: ["purchasing"], workcenters: ["purchase_orders"] },
  { type: "asset", label: "Assets", icon: "⚙", featureKeys: ["assets"], workcenters: ["assets"] },
  { type: "inventory_item", label: "Inventory", icon: "▧", featureKeys: ["purchasing"], workcenters: ["inventory"] },
  { type: "supplier", label: "Suppliers", icon: "⌂", featureKeys: ["suppliers"], workcenters: ["suppliers"] },
  { type: "product", label: "Products", icon: "▩", featureKeys: ["products"], workcenters: ["products"] },
  { type: "opportunity", label: "Deals", icon: "◈", featureKeys: ["pipeline"], workcenters: ["pipeline"] },
  { type: "contract_project", label: "Contract projects", icon: "▤", featureKeys: ["contract_projects"], workcenters: ["contract_projects"] },
  { type: "buyout_package", label: "Buy-out packages", icon: "▥", featureKeys: ["contract_projects"], workcenters: ["contract_projects"] },
  // Element codes of a contract project (0253): found by code or type; only a workspace with the Buildings add-on has any.
  { type: "project_element", label: "Element codes", icon: "▦", featureKeys: ["contract_buildings"], workcenters: ["contract_projects"] },
  { type: "drawing", label: "Drawings", icon: "◫", featureKeys: ["drawing_register"], workcenters: ["drawing_register"] },
  // Site receipts are found by number and delivery note. Site expenses are NOT searchable: an expense is private to its author, the project manager and the cost approvers, and search runs without that check.
  { type: "site_receipt", label: "Site receipts", icon: "▥", featureKeys: ["site_receipts"], workcenters: ["site_receipts"] },
  { type: "quality_check", label: "Quality checks", icon: "✓", featureKeys: ["quality"], workcenters: ["quality"] },
  { type: "quality_ncr", label: "NCRs", icon: "!", featureKeys: ["quality"], workcenters: ["quality"] },
  { type: "rfq", label: "RFQs", icon: "⇄", featureKeys: ["rfq"], workcenters: ["rfqs"] },
  { type: "estimate", label: "Estimates", icon: "∑", featureKeys: ["estimator"], workcenters: ["estimates"] },
  { type: "abm_program", label: "ABM programs", icon: "◎", featureKeys: ["abm"], workcenters: ["abm"] },
  // Mail is found by sender and subject only (the body is encrypted), and only in the channels the caller is on the team of:
  // that last rule is applied in globalSearchLive, not by a plain tenant-scoped spec.
  { type: "inbox_email", label: "Inbox", icon: "✉", featureKeys: ["inbox"], workcenters: ["inbox"] },
  { type: "project", label: "Projects", icon: "▦", featureKeys: ["wfm_projects"], workcenters: ["wfm"] },
  { type: "lead", label: "Leads", icon: "✦", featureKeys: ["leads"], workcenters: ["leads"] },
  // Workforce: visible via the Employees master-data grant, or to WFM
  // supervisors (whose access comes from wfm canEdit / employee record, not
  // an "employees" grant) -- see wfmSupervisor handling in allowedSearchTypes.
  { type: "employee", label: "Employees", icon: "⚇", featureKeys: ["business_roles", "wfm"], workcenters: ["employees"] },
];

/** Filters the registry down to what this tenant actually has enabled --
 * shared by the client (dropdown options) and server (which tables get
 * queried at all) so both agree on the same list. */
export function searchObjectsForFeatures(features?: Record<string, boolean>): SearchObjectDef[] {
  return SEARCH_OBJECTS.filter((o) => !o.featureKeys || o.featureKeys.some((k) => features?.[k] === true));
}

export function getSearchObject(type: string): SearchObjectDef | undefined {
  return SEARCH_OBJECTS.find((o) => o.type === type);
}

/**
 * Which object types the caller's Business Role grants let them search --
 * "all" when unrestricted (admins, members with no role assigned). Shared by
 * the search bar (client, from TenantProvider's viewableWorkcenters) and
 * /api/search (server, from resolvePermissions) so the dropdown and the
 * results always agree. `wfmSupervisor` additionally unlocks Workforce, whose
 * supervisor surfaces aren't gated by a viewable workcenter.
 */
export function allowedSearchTypes(
  viewable: ViewableWorkcenters,
  wfmSupervisor: boolean
): "all" | SearchObjectType[] {
  if (viewable === "all") return "all";
  const set = new Set(viewable);
  return SEARCH_OBJECTS
    .filter((o) => o.workcenters.some((wc) => set.has(wc)) || (o.type === "employee" && wfmSupervisor))
    .map((o) => o.type);
}

export type SearchResult = {
  type: SearchObjectType;
  id: string;
  title: string;
  subtitle: string;
  href: string;
  /** Which field matched -- shown as a small hint, e.g. "phone" for a PII
   * fallback match that wouldn't otherwise be obvious from title/subtitle. */
  matched: string;
  /** Row creation time -- lets the palette sort a category's expanded list
   * newest-first. Optional: legacy callers and odd tables may omit it. */
  created_at?: string | null;
};
