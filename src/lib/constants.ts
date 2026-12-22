// VeveyCRM constants — routes + navigation IA. Single source of truth.
// IA follows the customer journey (pillars), per PROJECT.md §4.

import type { PoPrintSettings } from "@/lib/pdf/poPrint";
import type { ElementItemConfig } from "@/lib/elementItems/types";
import type { PillarKey } from "./theme";
import type { CurrencyCode } from "./currency";
import type { ScoringRubric } from "./marketing/scoring";
import type { ContractElementsConfig } from "./elements/types";

// The single shared app URL — every tenant without a `custom_domain` is reached here.
// Hostnames other than this (and localhost, for dev) are resolved to a tenant via
// `tenants.custom_domain` in middleware.ts.
export const PRIMARY_HOST = "app.bpmsquare.com";

export function isPrimaryOrDevHost(host: string): boolean {
  return host === PRIMARY_HOST || host === "localhost" || host === "127.0.0.1";
}

/**
 * The origin a TENANT is reached at -- the only correct base for any link
 * that leaves the system (an email, a push, an invite). A client tenant
 * lives on its custom_domain; PRIMARY_HOST is the demo sandbox and nothing
 * else. Building a link from PRIMARY_HOST directly sent a BIM supervisor's
 * correction-request email to the demo workspace (P1, 2026-09-06); a unit
 * test now fails the build if any file does that again.
 */
export function tenantOrigin(customDomain: string | null | undefined): string {
  const host = (customDomain ?? "").trim() || PRIMARY_HOST;
  return `https://${host}`;
}

// Trusted identity headers set ONLY by middleware.ts, after it has already
// verified the session (supabase.auth.getUser(), a real network check) and
// resolved host -> tenant + role. Server-side code (supabase-server.ts) reads
// these to skip repeating that same auth + DB round trip on every request.
// Middleware unconditionally strips any client-supplied value for these names
// before setting its own, on every code path (including public/bypassed
// paths) — a request can never reach the app carrying a spoofed value.
export const TRUSTED_USER_ID_HEADER = "x-bpmsquare-user-id";
export const TRUSTED_EMAIL_HEADER = "x-bpmsquare-email";
export const TRUSTED_TENANT_ID_HEADER = "x-bpmsquare-tenant-id";
export const TRUSTED_ROLE_HEADER = "x-bpmsquare-role";
// Not identity-sensitive like the four above, but set the same way (stripped
// of any client-supplied value, then set once by middleware) so a Server
// Component layout can know the current request's pathname -- next/navigation
// has no built-in way to read that outside a page's own params. Used by the
// (app) layout's WFM-only redirect to avoid redirecting a request that's
// already for the redirect target (an infinite-redirect bug otherwise, since
// /wfm/me lives inside the same (app) route group the layout wraps).
export const PATHNAME_HEADER = "x-bpmsquare-pathname";

/** Business-user gate (0057): a membership is usable only if it isn't
 * admin-locked and today falls inside its validity window (null bounds are
 * open-ended). Lives here (not supabase-server.ts) so middleware.ts can
 * import it too -- both enforcement points must agree exactly. */
export function isMembershipActive(m: { is_locked?: boolean | null; valid_from?: string | null; valid_to?: string | null }): boolean {
  if (m.is_locked) return false;
  const today = new Date().toISOString().slice(0, 10);
  if (m.valid_from && today < m.valid_from) return false;
  if (m.valid_to && today > m.valid_to) return false;
  return true;
}

// @supabase/ssr's own cookie defaults set no `secure` flag at all (httpOnly:
// false is required by its architecture -- the browser client reads the same
// cookie via document.cookie -- so that one isn't overridden here). Passed as
// `cookieOptions` to every createServerClient/createBrowserClient call.
// Conditional on NODE_ENV so local http://localhost dev still works --
// browsers refuse to send a Secure cookie over plain HTTP.
export const SUPABASE_COOKIE_OPTIONS = { secure: process.env.NODE_ENV === "production" };

export const ROUTES = {
  login: "/login",
  pipeline: "/pipeline",
  pipelineNew: "/pipeline/new",
  pipelineNewTender: "/pipeline/new/tender",
  pipelineDetail: (id: string) => `/pipeline/${id}`,
  dashboard: "/",
  leads: "/leads",
  lead: (id: string) => `/leads/${id}`,
  partners: "/partners",
  marketing: "/marketing",
  marketingEmail: "/marketing/email",
  marketingIntelligence: "/marketing/intelligence",
  marketingNew: "/marketing/new",
  marketingCampaign: (id: string) => `/marketing/${id}`,
  marketingUnsubscribe: (accountId: string, token: string) => `/marketing/unsubscribe/${accountId}/${token}`,
  marketingInterest: (campaignId: string, accountId: string, token: string) => `/marketing/interest/${campaignId}/${accountId}/${token}`,
  marketingJourneys: "/marketing/journeys",
  marketingJourneyNew: "/marketing/journeys/new",
  marketingJourney: (id: string) => `/marketing/journeys/${id}`,
  marketingWhatsapp: "/marketing/whatsapp",
  marketingWhatsappNew: "/marketing/whatsapp/new",
  marketingWhatsappTemplate: (id: string) => `/marketing/whatsapp/${id}`,
  marketingWhatsappSetup: "/marketing/whatsapp/setup",
  marketingAttribution: "/marketing/attribution",
  marketingEvents: "/marketing/events",
  marketingEventNew: "/marketing/events/new",
  marketingEvent: (id: string) => `/marketing/events/${id}`,
  marketingNewsletters: "/marketing/newsletters",
  marketingNewsletterNew: "/marketing/newsletters/new",
  marketingNewsletter: (id: string) => `/marketing/newsletters/${id}`,
  marketingForms: "/marketing/forms",
  marketingFormNew: "/marketing/forms/new",
  marketingForm: (id: string) => `/marketing/forms/${id}`,
  marketingPreferences: (contactId: string, token: string) => `/marketing/preferences/${contactId}/${token}`,
  marketingClick: (campaignId: string, recipientId: string, index: number, token: string) => `/marketing/c/${campaignId}/${recipientId}/${index}/${token}`,
  marketingSignals: "/marketing/signals",
  marketingAbm: "/marketing/abm",
  marketingAbmNew: "/marketing/abm/new",
  marketingAbmProgram: (id: string) => `/marketing/abm/${id}`,
  marketingAbmTarget: (programId: string, targetId: string) => `/marketing/abm/${programId}/accounts/${targetId}`,
  // Flat link for places that only know the target id (Nova inbox, search): resolves the program and redirects.
  marketingAbmTargetShort: (targetId: string) => `/marketing/abm/targets/${targetId}`,
  marketingSegments: "/marketing/segments",
  marketingSegmentNew: "/marketing/segments/new",
  marketingSegment: (id: string) => `/marketing/segments/${id}`,
  marketingLeads: "/leads?view=scored",
  marketingLead: (id: string) => `/marketing/leads/${id}`,
  inbox: "/inbox",
  inboxMessage: (id: string) => `/inbox/${id}`,
  settingsInbox: "/settings/inbox",
  quotations: "/quotations",
  quotation: (id: string) => `/quotations/${id}`,
  quotationEdit: (id: string) => `/quotations/${id}/edit`,
  quotationNew: "/quotations/new",
  quotationPrint: (id: string) => `/quotations/${id}/print`,
  standardQuotes: "/standard-quotes",
  standardQuote: (id: string) => `/standard-quotes/${id}`,
  standardQuoteEdit: (id: string) => `/standard-quotes/${id}/edit`,
  standardQuoteNew: "/standard-quotes/new",
  standardQuotePrint: (id: string) => `/standard-quotes/${id}/print`,
  standardQuoteTemplates: "/standard-quotes/templates",
  standardQuoteTemplate: (id: string) => `/standard-quotes/templates/${id}`,
  salesOrders: "/sales-orders",
  salesOrder: (id: string) => `/sales-orders/${id}`,
  salesOrderNew: "/sales-orders/new",
  salesOrderPrint: (id: string) => `/sales-orders/${id}/print`,
  settingsOrderTypes: "/settings/order-types",
  settingsTenders: "/settings/tenders",
  contractProjects: "/contract-projects",
  contractProject: (id: string) => `/contract-projects/${id}`,
  contractProjectNew: "/contract-projects/new",
  siteHome: "/site",
  siteExpenses: "/site-expenses",
  siteExpense: (id: string) => `/site-expenses/${id}`,
  siteExpenseNew: "/site/expense",
  siteReceipts: "/site-receipts",
  siteReceipt: (id: string) => `/site-receipts/${id}`,
  siteReceiptNew: "/site/receipt",
  settingsSite: "/settings/site",
  quality: "/quality",
  qualityCheck: (id: string) => `/quality/checks/${id}`,
  qualityNcr: (id: string) => `/quality/ncrs/${id}`,
  qualityTemplate: (id: string) => `/quality/templates/${id}`,
  settingsQuality: "/settings/quality",
  settingsContractProjects: "/settings/contract-projects",
  drawings: "/drawings",
  productionOrders: "/production-orders",
  productionPlan: "/production-plan",
  drawing: (id: string) => `/drawings/${id}`,
  drawingNew: "/drawings/new",
  approval: (id: string) => `/approvals/${id}`,
  settingsDrawingTypes: "/settings/drawing-types",
  employees: "/employees",
  configPricing: "/settings/pricing",
  settingsNumberRanges: "/settings/number-ranges",
  configTemplates: "/settings/templates", // redirects to the Quotations templates tab
  configCustomFields: "/settings/custom-fields",
  cases: "/cases",
  caseNew: "/cases/new",
  amc: "/amc",
  workOrders: "/work-orders",
  workOrder: (id: string) => `/work-orders/${id}`,
  dispatch: "/dispatch",
  technicians: "/technicians",
  technicianNew: "/technicians/new",
  technician: (id: string) => `/technicians/${id}`,
  technicianConfig: (id: string) => `/technicians/${id}/config`,
  accounts: "/accounts",
  account: (id: string) => `/accounts/${id}`,
  accountNew: "/accounts/new",
  contacts: "/contacts",
  contactNew: "/contacts/new",
  contact: (id: string) => `/contacts/${id}`,
  assets: "/assets",
  assetNew: "/assets/new",
  asset: (id: string) => `/assets/${id}`,
  invoices: "/invoices",
  invoiceNew: "/invoices/new",
  invoice: (id: string) => `/invoices/${id}`,
  case: (id: string) => `/cases/${id}`,
  settings: "/settings",
  settingsGeneral: "/settings/general", // redirects to settingsCompany
  settingsCompany: "/settings/company",
  settingsPdfDocuments: "/settings/pdf-documents",
  settingsCurrency: "/settings/currency",
  settingsNavigation: "/settings/navigation",
  settingsQuoteTypes: "/settings/quote-types", // redirects to the Quotations offer types tab
  settingsDeveloper: "/settings/developer",
  settingsPush: "/settings/push",
  settingsMiddleware: "/settings/middleware",
  settingsWebhooks: "/settings/webhooks",
  settingsEmailOutput: "/settings/email-output",
  settingsAppearance: "/settings/appearance",
  settingsDashboard: "/settings/dashboard",
  settingsReset: "/settings/reset",
  settingsPeople: "/settings/people",
  settingsSso: "/settings/sso",
  settingsEntities: "/settings/entities",
  settingsCustomFields: "/settings/custom-fields",
  settingsTemplates: "/settings/templates",
  settingsQuotations: "/settings/quotations",
  settingsStatuses: "/settings/statuses", // redirects to the Quotations statuses tab
  settingsEmailTemplates: "/settings/email-templates", // redirects to the Quotations templates tab
  settingsSales: "/settings/sales", // redirects to the Products categories tab
  settingsProducts: "/settings/products",
  settingsProductCategories: "/settings/product-categories", // redirects to settingsProducts
  settingsItemTypes: "/settings/item-types", // redirects to settingsProducts
  settingsAssetPrintFields: "/settings/asset-print-fields", // redirects to the Quotations print tab
  settingsDeletionLog: "/settings/deletion-log",
  settingsConnectors: "/settings/connectors",
  settingsAccount360: "/settings/account-360",
  settingsCoverage: "/settings/coverage",
  settingsRfq: "/settings/rfq",
  settingsMarketingLeads: "/settings/marketing-leads",
  settingsMarketingConsent: "/settings/marketing-consent",
  settingsBrandKit: "/settings/brand-kit",
  settingsEstimateTemplates: "/settings/estimate-templates",
  settingsEstimateTemplate: (id: string) => `/settings/estimate-templates/${id}`,
  reports: "/reports",
  reportsTalk: "/reports/talk",
  admin: "/admin",
  adminTenant: (id: string) => `/admin/tenants/${id}`,
  suppliers: "/suppliers",
  supplierNew: "/suppliers/new",
  supplierGroups: "/suppliers/groups",
  supplier: (id: string) => `/suppliers/${id}`,
  products: "/products",
  productNew: "/products/new",
  product: (id: string) => `/products/${id}`,
  fenceProjects: "/fence-projects",
  fenceProjectNew: "/fence-projects/new",
  fenceProject: (id: string) => `/fence-projects/${id}`,
  inventory: "/inventory",
  inventoryNew: "/inventory/new",
  inventoryItem: (id: string) => `/inventory/${id}`,
  purchaseOrders: "/purchase-orders",
  purchaseOrderNew: "/purchase-orders/new",
  purchaseOrder: (id: string) => `/purchase-orders/${id}`,
  dataWorkbench: "/data-workbench",
  migration: "/migration",
  migrationNew: "/migration/new",
  migrationProject: (id: string) => `/migration/${id}`,
  migrationObject: (id: string, object: string) => `/migration/${id}/${object}`,
  wfmMe: "/wfm/me",
  // Nested under wfmMe on purpose -- the WFM-only confinement in
  // (app)/layout.tsx allows that prefix, so a sibling route would bounce a
  // plain employee out of their own timesheet.
  wfmMyDetails: "/wfm/me/details",
  wfmLiveBoard: "/wfm/live-board",
  wfmEmployees: "/wfm/employees",
  wfmEmployee: (id: string) => `/wfm/employees/${id}`,
  wfmCorrections: "/wfm/corrections",
  wfmRoster: "/wfm/roster",
  wfmProjects: "/wfm/projects",
  wfmProject: (id: string) => `/wfm/projects/${id}`,
  wfmProjectNew: "/wfm/projects/new",
  wfmLeave: "/wfm/leave",
  wfmSummary: "/wfm/summary",
  settingsWorkforce: "/settings/workforce",
  pricing: "/pricing",
  pricingToday: "/pricing/today",
  pricingSetup: "/pricing/setup",
  pricingHistory: "/pricing/history",
  pricingAdvanced: "/pricing/advanced",
  pricingRfqs: "/pricing/rfqs",
  rfqs: "/rfqs",
  rfqNew: "/rfqs/new",
  rfq: (id: string) => `/rfqs/${id}`,
  estimates: "/estimates",
  estimateNew: "/estimates/new",
  estimate: (id: string) => `/estimates/${id}`,
  processStudio: "/process-studio",
  processStudioNew: "/process-studio/new",
  processStudy: (id: string) => `/process-studio/${id}`,
  administration: "/administration",
  administrationChangeHistory: "/administration/change-history",
  administrationOutboundEmails: "/administration/outbound-emails",
  aiAutomation: "/ai-automation",
  aiAutomationAgent: (agent: string) => `/ai-automation/${agent}`,
  aiAutomationRun: (agent: string, runId: string) => `/ai-automation/${agent}/runs/${runId}`,
} as const;

export type NavItem = {
  label: string;
  href: string;
  icon: string;
  badge?: number;
  pillar: PillarKey;
  /** If set, item is hidden unless the tenant has this feature enabled. */
  featureKey?: string;
  /** Matches a WorkcenterKey (src/lib/permissions.ts) -- absent on pure
   * expand/collapse toggle rows (Sales/Service/Marketing/Master data), which
   * have no access of their own and are hidden only when every child is. */
  workcenterKey?: string;
  /** For a row that belongs to a group of modules (an Overview): shown when ANY of these flags / workcenters is on. */
  featureAnyOf?: string[];
  workcenterAnyOf?: string[];
  /** Hidden from a WFM login unless it's a supervisor (wfm_role=supervisor
   * or tenant admin) -- for items that share the "wfm" workcenter grant with
   * a plain employee's My Workforce page but aren't meant for them. The real
   * enforcement is server-side (requireWfmSupervisorPage); this only keeps
   * the sidebar from advertising a link that would redirect away. */
  supervisorOnly?: boolean;
  /** Shown only to a member with unrestricted workcenter access (tenant admin
   * or no Business Role) -- Settings. Never hideable from Navigation
   * visibility, so nobody can lock themselves out of it. */
  adminOnly?: boolean;
  /** Sub-items shown when this item is expanded in the sidebar -- the item
   * itself becomes an expand/collapse toggle rather than a direct link. */
  children?: NavItem[];
};

export type NavGroup = { group: string; items: NavItem[] };

// Grouped sidebar — a short workspace core (Dashboard/Accounts/Contacts) at
// the top, then one expandable parent per business function (Sales, Service,
// Marketing, Master data), mirroring the SAP-cloud-style module nav. Parents
// reuse the Marketing parent's children mechanism (expand/collapse row, not a
// link); a parent's href is its first child's route, used only as its
// stable identity key for expand-state/favourites persistence.
export const NAV: NavGroup[] = [
  {
    group: "WORKSPACE",
    items: [
      { label: "Dashboard", href: ROUTES.dashboard, icon: "◴", pillar: "blue", workcenterKey: "dashboard" },
      // Shared Inbox (0214, docs/design/estimator-unification-and-inbox.md): customer mail, read by a team and turned
      // into a Quote, Project, Case, Lead or Estimate. About the whole business, so it sits under Dashboard.
      { label: "Inbox", href: ROUTES.inbox, icon: "✉", pillar: "blue", featureKey: "inbox", workcenterKey: "inbox" },
      // Process Design Studio (0152, docs/process-design-studio-architecture.md): about
      // the whole business, not one pillar, so it sits under Dashboard.
      { label: "Process Design Studio", href: ROUTES.processStudio, icon: "◇", pillar: "blue", featureKey: "process_studio", workcenterKey: "process_studio" },
    ],
  },
  {
    group: "SALES & PROCUREMENT",
    items: [
      {
        label: "Sales", href: ROUTES.pipeline, icon: "₹", pillar: "blue",
        children: [
          // Leads sit in Sales: an enquiry becomes a lead, and a lead becomes a deal (PCBS process 2026-12-07). Intelligence keeps signals and ABM.
          { label: "Pipeline",   href: ROUTES.pipeline,   icon: "▦", pillar: "blue", featureKey: "pipeline", workcenterKey: "pipeline" },
          { label: "Leads", href: ROUTES.leads, icon: "✦", pillar: "blue", featureKey: "leads", workcenterKey: "leads" },
          // Project Estimator (0131, docs/estimator-architecture.md): template-driven
          // estimate -> BOM, WBS and cost build-up -> Standard Quote.
          { label: "Estimates", href: ROUTES.estimates, icon: "∑", pillar: "blue", featureKey: "estimator", workcenterKey: "estimates" },
          // Fence Configurator (0122): a Standard Quotes source, not its own
          // pillar -- lives beside the object it feeds, docs/fence-configurator-architecture.md.
          { label: "Fence Projects", href: ROUTES.fenceProjects, icon: "⌗", pillar: "blue", featureKey: "fence_projects", workcenterKey: "fence_projects" },
          // RFQ (0128): supplier quotations asked for when no cost/price is
          // found. Procurement, so it sits beside Purchase Orders.
          { label: "RFQs", href: ROUTES.rfqs, icon: "⇄", pillar: "blue", featureKey: "rfq", workcenterKey: "rfqs" },
          { label: "Quotations", href: ROUTES.quotations, icon: "₹", pillar: "blue", featureKey: "quotations", workcenterKey: "quotations" },
          { label: "Standard Quotes", href: ROUTES.standardQuotes, icon: "≡", pillar: "blue", featureKey: "standard_quotes", workcenterKey: "standard_quotes" },
          { label: "Sales Orders", href: ROUTES.salesOrders, icon: "▣", pillar: "blue", featureKey: "sales_orders", workcenterKey: "sales_orders" },
          { label: "Purchase Orders", href: ROUTES.purchaseOrders, icon: "⇱", pillar: "blue", featureKey: "purchasing", workcenterKey: "purchase_orders" },
          { label: "Contract Projects", href: ROUTES.contractProjects, icon: "▤", pillar: "blue", featureKey: "contract_projects", workcenterKey: "contract_projects" },
          // Drawing register (0255): numbered drawings with revisions and a release; only Released feeds the BOQ, estimate and handover.
          { label: "Drawings", href: ROUTES.drawings, icon: "◫", pillar: "blue", featureKey: "drawing_register", workcenterKey: "drawing_register" },
          // Visualize production orders (first draft): the D365 production orders on a 3D shop floor, a list and by project. Read-only.
          { label: "Visualize production orders", href: ROUTES.productionOrders, icon: "◈", pillar: "blue", featureKey: "production_visualize", workcenterKey: "production_visualize" },
          // Production plan (0283): the plant board, moulds against working days, and the release of planned elements to D365.
          { label: "Production plan", href: ROUTES.productionPlan, icon: "▥", pillar: "blue", featureKey: "production_plan", workcenterKey: "production_plan" },
          // Quality (0291): checklists, test samples, NCRs and the quality state of each piece.
          { label: "Quality", href: ROUTES.quality, icon: "⊛", pillar: "blue", featureKey: "quality", workcenterKey: "quality" },
          // Site receipt and Site expenses (0258, 0259): the phone home for site people, and the lists a manager approves from.
          { label: "Site", href: ROUTES.siteHome, icon: "⌂", pillar: "blue", featureAnyOf: ["site_receipts", "site_expenses"], workcenterAnyOf: ["site_receipts", "site_expenses"] },
          { label: "Invoices",   href: ROUTES.invoices,   icon: "⊟", pillar: "blue", featureKey: "invoices", workcenterKey: "invoices" },
        ],
      },
    ],
  },
  {
    group: "SERVICE",
    items: [
      {
        label: "Service", href: ROUTES.cases, icon: "☎", pillar: "teal",
        children: [
          { label: "Cases",         href: ROUTES.cases,       icon: "☎", pillar: "teal", featureKey: "cases", workcenterKey: "cases" },
          { label: "AMC contracts", href: ROUTES.amc,         icon: "▥", pillar: "teal", featureKey: "amc", workcenterKey: "amc" },
          { label: "Work orders",   href: ROUTES.workOrders,  icon: "▤", pillar: "amber", featureKey: "work_orders", workcenterKey: "work_orders" },
          { label: "Dispatch",      href: ROUTES.dispatch,    icon: "◷", pillar: "amber", featureKey: "dispatch", workcenterKey: "dispatch" },
          { label: "Technicians",   href: ROUTES.technicians, icon: "◍", pillar: "amber", featureKey: "technicians", workcenterKey: "technicians" },
        ],
      },
    ],
  },
  {
    // Marketing in two parts (docs/design/marketing-two-parts.md): this group is "reach people", the next one
    // is "know who is ready". Routes, feature flags and workcenter keys are unchanged; only the grouping and
    // two labels moved, so a saved Business Role grant keeps working.
    group: "MARKETING",
    items: [
      {
        label: "Marketing", href: ROUTES.marketing, icon: "📣", pillar: "purple",
        children: [
          { label: "Overview", href: ROUTES.marketing, icon: "◈", pillar: "purple", featureKey: "marketing", workcenterKey: "marketing" },
          { label: "Audiences", href: ROUTES.marketingSegments, icon: "⌗", pillar: "purple", featureKey: "marketing", workcenterKey: "marketing_segments" },
          // One Email entry for campaigns and newsletters: tabs Sends / Newsletters / Templates (the last two need
          // newsletter_studio and are gated on the page). /marketing and /marketing/newsletters redirect here.
          { label: "Email", href: ROUTES.marketingEmail, icon: "✉", pillar: "purple", featureKey: "marketing", workcenterKey: "marketing" },
          { label: "Journeys", href: ROUTES.marketingJourneys, icon: "↠", pillar: "purple", featureKey: "journeys", workcenterKey: "marketing_journeys" },
          { label: "Forms", href: ROUTES.marketingForms, icon: "☰", pillar: "purple", featureKey: "marketing_forms", workcenterKey: "marketing_forms" },
          { label: "WhatsApp", href: ROUTES.marketingWhatsapp, icon: "☏", pillar: "purple", featureKey: "whatsapp_marketing", workcenterKey: "marketing_whatsapp" },
          { label: "Events", href: ROUTES.marketingEvents, icon: "◷", pillar: "purple", featureKey: "marketing_events", workcenterKey: "marketing_events" },
        ],
      },
    ],
  },
  {
    group: "INTELLIGENCE",
    items: [
      {
        label: "Intelligence", href: ROUTES.marketingIntelligence, icon: "◎", pillar: "purple",
        children: [
          { label: "Overview", href: ROUTES.marketingIntelligence, icon: "◈", pillar: "purple", featureAnyOf: ["buying_signals", "leads", "abm", "marketing_attribution"], workcenterAnyOf: ["signals", "leads", "abm", "marketing_attribution"] },
          { label: "Buying signals", href: ROUTES.marketingSignals, icon: "◎", pillar: "purple", featureKey: "buying_signals", workcenterKey: "signals" },
          { label: "ABM programs", href: ROUTES.marketingAbm, icon: "◆", pillar: "purple", featureKey: "abm", workcenterKey: "abm" },
          { label: "Results", href: ROUTES.marketingAttribution, icon: "⌁", pillar: "purple", featureKey: "marketing_attribution", workcenterKey: "marketing_attribution" },
        ],
      },
    ],
  },
  {
    group: "MASTER DATA",
    items: [
      {
        label: "Master data", href: ROUTES.accounts, icon: "▧", pillar: "green",
        children: [
          { label: "Accounts",        href: ROUTES.accounts,       icon: "▣", pillar: "green", featureKey: "accounts", workcenterKey: "accounts" },
          { label: "Contacts",        href: ROUTES.contacts,       icon: "◉", pillar: "green", featureKey: "contacts", workcenterKey: "contacts" },
          // Client reorg 2026-08-22: Partners (from Marketing) and
          // Accounts/Contacts (from Workspace) live with the master data.
          { label: "Partners",        href: ROUTES.partners,       icon: "⌂", pillar: "green", featureKey: "partners", workcenterKey: "partners" },
          { label: "Suppliers",       href: ROUTES.suppliers,      icon: "◫", pillar: "green", featureKey: "suppliers", workcenterKey: "suppliers" },
          { label: "Products",        href: ROUTES.products,       icon: "▩", pillar: "green", featureKey: "products", workcenterKey: "products" },
          { label: "Inventory",       href: ROUTES.inventory,      icon: "▨", pillar: "green", featureKey: "purchasing", workcenterKey: "inventory" },
          { label: "Assets",          href: ROUTES.assets,         icon: "▧", pillar: "green", featureKey: "assets", workcenterKey: "assets" },
          // Employees ships as part of the Business Roles/Business Users
          // bundle, so it shares that bundle's rollout flag rather than
          // getting its own.
          { label: "Employees",       href: ROUTES.employees,      icon: "⚇", pillar: "green", featureKey: "business_roles", workcenterKey: "employees" },
        ],
      },
    ],
  },
  {
    group: "WORKFORCE",
    items: [
      {
        label: "Workforce", href: ROUTES.wfmMe, icon: "⧖", pillar: "amber",
        children: [
          { label: "My Workforce", href: ROUTES.wfmMe, icon: "◈", pillar: "amber", featureKey: "wfm", workcenterKey: "wfm" },
          { label: "Live board",   href: ROUTES.wfmLiveBoard,   icon: "◉", pillar: "amber", featureKey: "wfm", workcenterKey: "wfm", supervisorOnly: true },
          { label: "Workforce employees", href: ROUTES.wfmEmployees,   icon: "⚇", pillar: "amber", featureKey: "wfm", workcenterKey: "wfm", supervisorOnly: true },
          { label: "Corrections", href: ROUTES.wfmCorrections, icon: "✓", pillar: "amber", featureKey: "wfm", workcenterKey: "wfm", supervisorOnly: true },
          { label: "Roster", href: ROUTES.wfmRoster, icon: "▦", pillar: "amber", featureKey: "wfm", workcenterKey: "wfm", supervisorOnly: true },
          // Project costing carries its OWN featureKey, so an attendance-only
          // tenant with `wfm` never sees it (WFM_PROJECT_COSTING.md §8).
          { label: "Projects", href: ROUTES.wfmProjects, icon: "◱", pillar: "amber", featureKey: "wfm_projects", workcenterKey: "wfm", supervisorOnly: true },
          { label: "Leave & Holidays", href: ROUTES.wfmLeave, icon: "☀", pillar: "amber", featureKey: "wfm", workcenterKey: "wfm", supervisorOnly: true },
          { label: "Time Summary", href: ROUTES.wfmSummary, icon: "▤", pillar: "amber", featureKey: "wfm", workcenterKey: "wfm", supervisorOnly: true },
        ],
      },
    ],
  },
  {
    group: "AI AUTOMATION",
    items: [
      { label: "AI automation", href: ROUTES.aiAutomation, icon: "✧", pillar: "purple", featureKey: "crew", workcenterKey: "crew" },
    ],
  },
  {
    group: "INSIGHTS",
    items: [
      { label: "Analytics", href: ROUTES.reports, icon: "◫", pillar: "purple", featureKey: "reports", workcenterKey: "reports" },
      { label: "Pricing", href: ROUTES.pricingToday, icon: "₹", pillar: "amber", featureKey: "pricing_engine", workcenterKey: "pricing" },
    ],
  },
  {
    group: "ADMIN",
    items: [
      { label: "Data Workbench", href: ROUTES.dataWorkbench, icon: "⇅", pillar: "teal", featureKey: "data_workbench", workcenterKey: "data_workbench" },
      { label: "Migration", href: ROUTES.migration, icon: "⇉", pillar: "teal", featureKey: "data_migration", workcenterKey: "migration" },
      { label: "Audit & Users", href: ROUTES.administration, icon: "⛨", pillar: "teal", featureKey: "administration", workcenterKey: "administration" },
      { label: "Settings", href: ROUTES.settings, icon: "◈", pillar: "teal", adminOnly: true },
    ],
  },
];

// ── Quote type registry ───────────────────────────────────────────────────────
// Add a new entry here to register a new quote type. No DB change needed.
// When the form for that type is built, set `available: true`.

export const QUOTE_TYPES = [
  {
    id:          "quotation",
    label:       "Quotation",
    description: "Full quotation with Sl no, Particulars, UOM, Qty, Rate and Amount",
    icon:        "₹",
    available:   true,
  },
  {
    id:          "technical",
    label:       "Technical Offer",
    description: "Scope and quantities only — no pricing. Sl no, Particulars, UOM, Qty",
    icon:        "⚙",
    available:   true,
  },
  {
    id:          "budgetary",
    label:       "Budgetary Offer",
    description: "Budget estimate for a group of motors — same fields as a Quotation",
    icon:        "◈",
    available:   true,
  },
  {
    id:          "supply",
    label:       "Supply Quotation",
    description: "Sale of motors, parts or equipment — with HSN codes and GST per line",
    icon:        "📦",
    available:   true,
  },
  {
    id:          "amc",
    label:       "AMC Contract",
    description: "Annual maintenance coverage, visit schedule and equipment list",
    icon:        "▥",
    available:   false,
  },
  {
    id:          "installation",
    label:       "Installation",
    description: "Civil, electrical, commissioning and site-specific scope",
    icon:        "⚡",
    available:   false,
  },
] as const;

export type QuoteTypeId = typeof QUOTE_TYPES[number]["id"];

export const OFFER_TYPE_LABEL: Record<string, string> = {
  quotation:  "Quotation",
  technical:  "Technical Offer",
  budgetary:  "Budgetary Offer",
  supply:     "Supply",
  repair:     "Repair Quotation",
};

export const UOM_OPTIONS = ["Nos", "Job", "Set", "Mtr", "Kg", "Ltr", "Box", "Pair", "Lot", "LSM", "Ton"] as const;

export const MOBILE_BREAKPOINT = 780;

// TenantEntity — shape stored in tenants.config.entities[].
// Populated by the local admin via Settings → Entities.
// Used in PDF headers/footers and quotation entity selectors.
export type TenantEntity = {
  id: string;
  name: string;
  short_name: string;
  tagline?: string;
  address: string;
  phone?: string;
  email?: string;
  gstin?: string;
  is_default: boolean;
  // Saudi e-invoicing seller unit (einvoicing_ksa, E1). An entity IS the seller unit: these are the fields ZATCA
  // needs on top of the generic ones above. `vat_number` is the 15-digit VAT registration number; when it is empty
  // the generic `gstin` ("Tax ID") is read instead, so a workspace that already typed its VAT number there does not
  // re-enter it. All optional and ignored unless the workspace has the flag.
  vat_number?: string;
  crn?: string;
  name_ar?: string;
  building_number?: string;
  street?: string;
  district?: string;
  city?: string;
  postal_code?: string;
  country?: string;
  // Extra identification lines printed in the page frame, for example a vendor number a customer assigned (PDF design,
  // slice 1). `print: "always"` prints it on every document of this entity; "selected_customers" prints it only for the
  // accounts that tick it in "Print on documents". Nothing in code knows what any particular id means.
  extra_ids?: EntityExtraId[];
};

export type EntityExtraId = { id: string; label: string; value: string; print: "always" | "selected_customers" };

// ── PDF design (PDF redesign, slice 1) ───────────────────────────────────────────────────────────────────────────────
// tenants.config.pdf_design: the page frame every framed PDF wears. Absent = the standard look, byte for byte.
// Read through src/lib/pdf/design.ts (sanitizePdfDesign) and resolved by src/lib/pdf/frame.ts, never directly.
export type PdfFrameToken =
  | "entity_name" | "entity_name_ar" | "address" | "phones" | "email" | "web" | "cr" | "vat" | "extra_ids"
  | `text:${string}`;
export type PdfDesign = {
  page: { size: "A4" | "Letter"; margins_mm: { top: number; right: number; bottom: number; left: number } };
  font: "print_sans" | "arial_like";
  base_pt: 9 | 10 | 11;
  colors: { text: string; band: string; band_text: string; sub_band: string; table_head: string; rule: string };
  header: { logo: "left" | "center" | "right" | "none"; logo_height_mm: number; lines: PdfFrameToken[]; title_band: boolean };
  footer: { rule: boolean; left: PdfFrameToken[]; right: PdfFrameToken[]; page_numbers: boolean; strip: string[] | null };
  table: { borders: "grid" | "rows"; zebra: boolean };
};

// TenantTaxConfig — shape stored in tenants.config.tax.
export type TenantTaxConfig = {
  label: string;   // e.g. "GST", "VAT", "MwSt"
  rate: number;    // percentage, e.g. 18
  inclusive: boolean;
};

// ── Label maps (safe to import in client components) ─────────────────────────

export const CASE_STATUS_LABEL: Record<string, string> = {
  intake:          "Intake",
  inspection:      "Inspection",
  report_sent:     "Report sent",
  report_approved: "Report approved",
  quote_sent:      "Quote sent",
  quote_approved:  "Quote approved",
  in_repair:       "In repair",
  qa:              "QA",
  ready:           "Ready",
  closed:          "Closed",
  buyback:         "Buyback",
  scrapped:        "Scrapped",
};

export const CASE_TYPE_LABEL: Record<string, string> = {
  amc:    "AMC",
  adhoc:  "Adhoc",
  direct: "Direct",
};

// TenantFeatures — which optional modules are enabled for this tenant.
// Defined here (not tenant.ts) so client components can import the type safely.
export type TenantFeatures = {
  leads: boolean;
  pipeline: boolean;
  amc: boolean;
  dispatch: boolean;
  invoices: boolean;
  partners: boolean;
  ai_assistant: boolean;
  db_export: boolean;
  purchasing: boolean;
  marketing: boolean;
  // Rolled out to the demo tenant only for now -- off by default everywhere
  // else (including existing clients) until explicitly turned on per tenant
  // via /admin/tenants/[id].
  change_history: boolean;
  outbound_email: boolean;
  business_roles: boolean;
  standard_quotes: boolean;
  gmail_reply_threading: boolean;
  quote_lines_dw: boolean;
  wfm: boolean;
  // Project costing inside WFM (0104, WFM_PROJECT_COSTING.md). A SEPARATE
  // flag from `wfm` on purpose: attendance-only tenants must not gain a
  // project dropdown, a projects screen or a project column on the summary
  // just because they bought WFM. Missing key reads false; level 1
  // (attribution — hours per project, no money anywhere) is all this flag
  // turns on. Cost rates, rate cards and client approval are later levels
  // with their own flags.
  wfm_projects: boolean;
  // Core-module subscription flags (0067). Every nav item now carries one,
  // so a tenant only sees the modules they actually bought -- previously
  // these twelve were ungated and shown to everyone regardless. A MISSING
  // key reads as false (hidden), which is why 0067 backfills all of them to
  // true for every pre-existing tenant: without that, adding these gates
  // would silently strip live clients' navigation.
  accounts: boolean;
  contacts: boolean;
  quotations: boolean;
  cases: boolean;
  work_orders: boolean;
  technicians: boolean;
  assets: boolean;
  suppliers: boolean;
  products: boolean;
  reports: boolean;
  data_workbench: boolean;
  administration: boolean;
  // PricingEngine (docs/pricing-engine-architecture.md): the dynamic pricing
  // product. Demo tenant only until sold; Small Scale Pricing is unaffected.
  pricing_engine: boolean;
  // Separate, narrower opt-in that lets a quote line actually pull a live
  // price from PricingEngine's PUBLISHED "default" Price Book (spec: "never
  // a forced migration") -- a tenant can have the Pricing workcenter without
  // this ever touching a real quote. Both flags are required at every call
  // site; default OFF, missing key reads false.
  pricing_engine_quotes: boolean;
  // The Next Experience program (owner doctrine 2026-08-19, bpmsquarecore
  // §10): the 3-layer theme, engagement layer, and every future "2050"
  // interaction change live behind THIS platform-admin-only flag. Missing
  // key reads false, so every existing tenant is untouched by default --
  // the demo tenant is where it gets proven before any client sees it.
  next_experience: boolean;
  // The "Enterprise" theme (owner correction 2026-08-25: it shipped without
  // a gate and surfaced directly in the demo tenant's own picker -- not the
  // design. Platform-admin-only, same shape as next_experience: proven on
  // the demo tenant first, missing key reads false so every existing tenant
  // is untouched.
  enterprise_theme: boolean;
  // The "Spectacular" theme (owner request 2026-09-19, from an Able Pro
  // dashboard reference): nextgen's structure with a softer, bluer, rounder
  // palette. Same platform-admin-only shape as the two flags above -- proven
  // on the demo tenant before any client sees it, missing key reads false.
  // Covers BOTH palettes ("spectacular" navy and "spectacular_purple" lilac,
  // added 2026-09-20): they are one direction rendered in two hues, sharing
  // every rule, so a second flag would gate nothing a tenant with this one
  // cannot already reach.
  spectacular_theme: boolean;
  // Coverage (owner decision 2026-08-26, from the "Orbit" proposal): the
  // rule-based Team/Segment/Coverage org model, replacing flat territory/
  // sales_org picklists with computed rules -- also drives auto-ownership,
  // product availability gating, and per-coverage ERP routing. A sold
  // module like products/pricing_engine, not an experimental-UI flag; still
  // default OFF (missing key reads false) since it can reassign account
  // ownership and reroute ERP pushes once on.
  coverage_model: boolean;
  // AI Report Builder ("talk to data", docs/ai-report-builder-architecture.md):
  // natural-language questions compiled to the same validated query engine the
  // v1 API uses, answered with a chart/table over live data. Calls the model
  // on every fresh question (saved reports don't), so this stays an explicit
  // opt-in flag like pricing_engine/coverage_model rather than bundled into
  // the existing `reports` flag -- default OFF, missing key reads false.
  ai_reports: boolean;
  // Fence Configurator (docs/fence-configurator-architecture.md, Phase C):
  // parametric takeoff + BOM, priced through the same engine standard_quotes
  // already uses. Mid-build -- Phase A/B/C only, no CRUD screens or nav yet
  // (deliberate per bpmsquarecore §10: one piece at a time). Demo tenant only
  // until the §3b checklist is walked in full; default OFF, missing key
  // reads false, same shape as pricing_engine.
  fence_projects: boolean;
  // RFQ (0128, docs/rfq-architecture.md): request for quotation to suppliers
  // when no cost or price can be found -- a standard object raised from
  // quotes, deals, cases, inspections, work orders and fence projects, with
  // the supplier conversation (send AND receive) inside the tenant. A sold
  // module: default OFF, missing key reads false. Tenants without it keep
  // the older single-supplier pricing RFQ under Pricing.
  rfq: boolean;
  // Project Estimator (0131, docs/estimator-architecture.md): generic,
  // template-driven estimates (inputs + rates + rule lines -> BOM, WBS, cost
  // build-up -> Standard Quote). A sold module: default OFF, missing key
  // reads false.
  estimator: boolean;
  // Marketing platform M0 (docs/marketing-platform-architecture.md): lead
  // scoring, the consent ledger's settings and the lead stages. A platform-
  // admin-only flag (set in /admin/tenants, never by a workspace admin):
  // default OFF, missing key reads false, and with it off every lead screen,
  // lead route and settings page is exactly what it was before this existed.
  // Needs `marketing`.
  marketing_scoring: boolean;
  // Process Design Studio (0152, docs/process-design-studio-architecture.md): a
  // prospect or client describes how they work and gets a cited fit report,
  // proposed changes and a plan. A sold module, set only by a platform admin
  // in /admin/tenants: default OFF, missing key reads false. The demo
  // tenant has it on (scripts/seed-process-studio-demo.sql).
  process_studio: boolean;
  // Newsletter Studio (0141-0143, docs/newsletter-studio-architecture.md):
  // multilingual newsletter designs, templates and versions, handed to the
  // existing campaign send path. A platform-admin-only flag (set in
  // /admin/tenants, never by a workspace admin): default OFF, missing key
  // reads false, and with it off there is no menu item, no route and no
  // change to any campaign page. Needs `marketing`.
  newsletter_studio: boolean;
  // Buying signals (0175-0179, docs/signals-architecture.md): "Who is in
  // market", a ranked, explainable list of accounts built only from first-party
  // events. A platform-admin-only flag (set in /admin/tenants, never by a
  // workspace admin): default OFF, missing key reads false, and with it off
  // there is no menu item, no route and no cron work for the tenant. Needs
  // `marketing`.
  buying_signals: boolean;
  // Forms and the Preference Centre (0170-0172, docs/shells/forms-shell.md):
  // forms hosted on the tenant's own domain and embedded on its website, each
  // submit recording consent and creating the contact and a lead. A
  // platform-admin-only flag (set in /admin/tenants): default OFF, missing key
  // reads false. With it off the public routes answer 404 and there is no menu
  // item. Needs `marketing`.
  marketing_forms: boolean;
  // Account-Based Marketing (0180-0182, docs/abm-architecture.md): programs,
  // target accounts and buying groups as their own object. A platform-admin-
  // only flag (set in /admin/tenants, never by a workspace admin): default
  // OFF, missing key reads false, and with it off there is no menu item, no
  // route and no card on any other screen. Needs `marketing`.
  abm: boolean;
  // Journeys (0165-0169, docs/shells/journeys-shell.md): automated follow-ups
  // that start from an event and run over days. A platform-admin-only flag:
  // default OFF, missing key reads false; with it off there is no menu item,
  // no route and no runner work for the workspace. Needs `marketing`.
  journeys: boolean;
  // WhatsApp marketing (0185-0188, docs/shells/whatsapp-shell.md): approved
  // templates, a consent-gated send, an inbound webhook and a journey step. A
  // platform-admin-only flag: default OFF, missing key reads false; with it off
  // there is no menu item, no route, no webhook and no journey step. Needs
  // `marketing`.
  whatsapp_marketing: boolean;
  // Attribution (0190-0192, docs/shells/attribution-shell.md): "Revenue by
  // source", the deals and revenue each campaign, newsletter, form, journey,
  // WhatsApp template and event touched, by first touch, last touch
  // or linear. Read-only on the data it reads. A platform-admin-only flag:
  // default OFF, missing key reads false; with it off there is no menu item,
  // no route and no cron work for the workspace. Needs `marketing`.
  marketing_attribution: boolean;
  // Marketing events (0195-0196, docs/shells/events-shell.md): webinars, shows,
  // roadshows and site visits, registration through an existing Form, check-in
  // by staff, a results panel and a follow-up journey for attendees or
  // no-shows. A platform-admin-only flag: default OFF, missing key reads false;
  // with it off there is no menu item, no route and no hook on any form. Needs
  // `marketing` and `marketing_forms`.
  marketing_events: boolean;
  // Integration middleware (docs/design/integration-middleware.md): one page for
  // everything about sync -- connections, what goes out when a Standard Quote is
  // awarded or rejected, mapping, the message monitor, resync. A platform-admin-
  // only flag (set in /admin/tenants, never by a workspace admin): default OFF,
  // missing key reads false; with it off nothing changes for the workspace -- no
  // menu item, no route, no logging, no event dispatch.
  integration_middleware: boolean;
  // Webhooks library (docs/design/webhooks-library.md): one list where every webhook
  // is created and kept -- Event webhooks (the change feed) and Call webhooks (fired
  // by a Standard Quote award, a record button or a Coverage route, each a Monitor
  // row). A platform-admin-only flag: default OFF, missing key reads false; with it
  // off the workspace keeps today's Webhooks & push page and sees nothing new.
  webhooks_library: boolean;
  // Assistant actions (docs/design/assistant-smarter.md, section 3): lets the AI assistant propose a new record as a
  // confirm card. Nothing is created until the person presses the button on the card, and the record is made by the
  // object's own create route. A platform-admin-only flag: default OFF, missing key reads false; needs `ai_assistant`
  // and `next_experience`. With it off the assistant has no create tool and POST /api/ai/act answers 403.
  ai_assistant_actions: boolean;
  // Assistant web research (docs/design/assistant-smarter.md section 2): the dock may ask "Do you want me to search the
  // web for this?" and, on a yes, run one isolated search on our key and answer with sources. A platform-admin-only
  // flag: a missing key reads false and an existing workspace is never changed; needs ai_assistant. A NEW workspace gets it on
  // together with ai_assistant (see moduleDependencies.ts). With it off the search, analysis and report tools are not offered.
  ai_assistant_web: boolean;
  // Shared Inbox (0214, docs/design/estimator-unification-and-inbox.md): customer mail arrives on a forwarding address (or
  // is read from the company's own mailbox), is read and answered by a team, and is turned into a Quote, Project, Case,
  // Lead or Estimate with its drawings copied across. A platform-admin-only flag (set in /admin/tenants, never by a
  // workspace admin): default OFF, missing key reads false; with it off there is no menu item, no route, no webhook
  // routing and no polling for the workspace. Mail content is private: there is no v1 API endpoint for it.
  inbox: boolean;
  // Sales Orders (docs/design/sales-order.md, build spec SO1): an order made here from an accepted quote or won
  // deal, with order types, availability from master data, PDF/email/WhatsApp and files. A platform-admin-only
  // flag: default OFF, missing key reads false; with it off there is no menu item, no route, no API answer and no
  // button on a quote. ERP replication, ERP checks and sending to an ERP are later phases (SO2/SO3).
  sales_orders: boolean;
  // Saudi e-invoicing, phase E1 "Data readiness" (docs/design/saudi-einvoicing-plan.md): the seller and buyer tax
  // identity, per-line VAT category and rate, document types (standard, simplified, credit and debit note), a gap-free
  // per-seller counter, a bilingual Arabic/English invoice and a Ready / Not ready check that lists what is missing.
  // No submission to ZATCA yet (E2+). A platform-admin-only flag: default OFF, missing key reads false; with it off
  // nothing new appears on a screen, an export, the API or a printed invoice. Until the Region pack framework exists
  // this flag together with `config.einvoicing.scheme` IS the Region pack switch (see src/lib/einvoicing/gate.ts).
  // Needs `invoices`.
  einvoicing_ksa: boolean;
  // GCC tender deals, slice 1 (docs/design/gcc-tender-deals.md): the Pipeline gains a Tenders tab. A tender is an ordinary
  // deal plus one row in `opportunity_tenders` (no column is added to `opportunities`); it has its own stages (received,
  // bid/no-bid, estimating, submitted, clarifications, awarded, lost, no-bid), a closing-date countdown, a recorded bid
  // decision, a bid-bond block, closing-date reminders, and an Inbox "Deal" create type. A platform-admin-only flag:
  // default OFF, missing key reads false; with it off every standard path (deal create, board, stage change, Inbox menu,
  // nav) behaves exactly as before. Needs `pipeline`.
  gcc_tender: boolean;
  // The Deal Room (slice 2 of the same design): one internal room per tender deal where colleagues discuss the bid (messages,
  // files, questions, decisions). Internal workspace members only (design section 10). Platform-admin-only, default OFF;
  // needs gcc_tender.
  deal_room: boolean;
  // Contract projects, slice 5a of the same design (docs/design/gcc-tender-deals.md section 15): the project a won tender becomes, with
  // its cost budget by resource type and cost code, numbered revisions with a reason, a manager-approved baseline and an Excel
  // handover stand-in. Not the Workforce "Projects". Platform-admin-only, default OFF; needs gcc_tender. With it off there is no
  // menu item, route, API answer or button on a deal, and the new tables are never queried.
  contract_projects: boolean;
  // Buildings and element codes of contract projects (migration 0253, docs/design/pcbs-buildings-elements.md): a building is a level-1 WBS item with a code,
  // an element is a contract line with a type, a unique code and a second (model) quantity, and a model comparison sets the drawings beside the budget.
  // Platform-admin-only, default OFF; needs contract_projects. With it off no screen, route or API answer shows any of it.
  contract_buildings: boolean;
  // Drawing register (docs/design/pcbs-drawing-register.md): numbered drawings with append-only revisions, a status flow
  // (draft, in review, released, superseded), release by named approvers, element schedules and a comparison of a new revision.
  // Only a RELEASED revision feeds the BOQ, estimate and handover. Platform-admin-only, default OFF, missing key = false; with it off
  // there is no menu item, route, API answer or button, and the new tables are never queried.
  drawing_register: boolean;
  // Site receipt and Site expenses (docs/design/pcbs-site-receipt-expenses.md): a person on site records, on a phone, what physically arrived
  // (a receipt: evidence, no cost) and what they spent (an expense: a cost claim a manager approves, counted as recorded on its budget line).
  // Two platform-admin-only flags, each default OFF, a missing key reads false: with them off there is no menu item, screen, tab, API answer
  // or button. Both need contract_projects.
  site_receipts: boolean;
  site_expenses: boolean;
  // AI automation (docs/design/nova-crew-agents.md, section 3.1): the workcenter of pre-built agents. Three platform-admin-only
  // flags (set in /admin/tenants, never by a workspace admin), each default OFF, a missing key reads false, and none depends on
  // Nova or the dock assistant. `crew` = the page and the runner exist; `crew_tender_watch` needs gcc_tender + pipeline;
  // `crew_attendance` needs wfm. Attendance must stay off for every real workspace until the owner has the written acceptance.
  crew: boolean;
  crew_tender_watch: boolean;
  crew_attendance: boolean;
  // Project cost-to-complete and profitability dashboards (docs/design/pcbs-project-dashboards.md): the Health card on a contract project,
  // its Forecast tab, four KPI tiles and three dashboard blocks, and a Reports table. Cost and margin are internal. Platform-admin-only,
  // default OFF, a missing key reads false; needs `contract_projects`. The ERP half shows "Not connected" until a read-back lands.
  project_dashboards: boolean;
  // D365 insights (docs/design/pcbs-d365-insights-2026-12-07.md): production orders and project item requirements read back from Finance &
  // Operations into two read-only tables, six dashboard blocks and two Talk to data sources. Nothing is ever written to the ERP. Platform-admin-only,
  // default OFF, a missing key reads false; needs `contract_projects` and a connected Finance & Operations.
  erp_insights: boolean;
  // Visualize production orders (docs: first draft 2026-12): a 3D shop floor, an orders list and a by-project view of the production orders read back
  // from Finance & Operations, with route, BOM and resources. Read-only. Platform-admin-only, default OFF, a missing key reads false; needs
  // `contract_projects` and `erp_insights`.
  production_visualize: boolean;
  // Production plan (docs/design/production-plan.md): the plant board (moulds down, working days across), planned elements per mould and day, and their
  // release to Finance & Operations as production orders. Platform-admin-only, default OFF, a missing key reads false; needs `contract_projects`.
  production_plan: boolean;
  // Quality (docs/design/quality-workcenter.md): checklist templates, quality checks, test samples, NCRs and the piece's quality state.
  // platform-admin-only, default OFF, a missing key reads false; needs nothing.
  quality: boolean;
  // Migration (docs/design/migration-app.md): moves a company's data from an old Dynamics system (AX 2009/2012/2019, NAV, BC
  // on-premises, GP or files) into Dynamics 365 Finance & Operations or Business Central, with a test run, totals and a sign-off.
  // A platform-admin-only flag: default OFF, missing key reads false; with it off there is no menu item, no route, and every
  // /api/migration address answers 404. Workspace admins only, even with it on.
  data_migration: boolean;
};

// WfmConfig — tenant-level WFM (attendance) settings, stored in
// tenants.config.wfm. Per-shift settings (grace, night allowance) live on
// wfm_shifts rows, not here.
export type WfmConfig = {
  // IANA timezone all attendance day-boundary/lateness logic runs in.
  timezone: string;
  // Working hours exclude break time (net = out − in − breaks). Client
  // decision 2026-08-05, overriding the original spec's "breaks are
  // informational only"; kept as config so a tenant can revert to gross.
  deduct_breaks: boolean;
  // Every N late marks in a calendar month = 1 half-day deduction (counted
  // in the CA summary only — no money math).
  late_marks_per_half_day: number;
  // Unused leave carries into next year (false = lapses).
  leave_carry_forward: boolean;
  // Punch selfies purged after this many days (enrollment photos are kept
  // until employee deletion — DPDP).
  selfie_retention_days: number;
  // flag_only: async face compare vs enrolled photo sets a face_mismatch
  // flag; never blocks a punch.
  face_verification_mode: "off" | "flag_only";
  // Kiosk face punch: a registered door tablet identifies an enrolled
  // employee by face (1:N, server-side behind our API) and offers the
  // valid punch buttons -- no login on the device. Default off; the whole
  // surface (enrollment, kiosk registration, /kiosk) hangs off this key.
  face_punch: "off" | "kiosk";
  // Weekly off days, 0 = Sunday … 6 = Saturday.
  week_off_days: number[];
  // block: punch outside every site's geofence is rejected (409). flag:
  // punch succeeds, within_geofence=false + flags.outside_geofence (today's
  // only behavior). off: no site match attempted at all, no flag either.
  geofence_mode: "block" | "flag" | "off";
  // Hard location gate for the shift punch (check in / check out only --
  // breaks and OT are left alone, since those often happen indoors where a
  // fix is slow or impossible). Defaults OFF so no existing tenant's
  // punching changes; enabled in Settings -> Workforce.
  //
  // Enforced SERVER-side in /api/wfm/punch, not just in the UI. It matters
  // because denying location used to be a way AROUND geofence_mode:"block":
  // that check only rejects a punch it can PROVE is outside, so a punch it
  // can't place at all sailed through with a flag. geofence_mode "block"
  // therefore now implies this too.
  //
  // There is no matching require_selfie key on purpose: a selfie is already
  // mandatory for check in/out (startPunch routes both through the camera,
  // and a denied camera ends the punch), so a toggle would be a no-op.
  require_location: boolean;
  // Which punch kinds demand a selfie. "shift" is exactly what the product
  // did before this setting existed (check in/out plus mobile-work and
  // business-trip starts), so it is the default and no tenant's behaviour
  // moves. "off" is the genuinely new capability -- a selfie used to be
  // mandatory with no way to decline, which a DPDP-conscious tenant may not
  // want. "all" extends it to breaks and overtime.
  //
  // Enforced on the punch screen, which is where a camera permission can
  // actually be demanded: a denied camera ends the punch, it does not fall
  // through. The punch route additionally stamps flags.selfie_required so a
  // recorded punch that never received its image is findable afterwards --
  // it cannot reject at punch time, because the image is uploaded in a
  // second request once the event exists.
  selfie_mode: "off" | "shift" | "all";
  /** Where a login whose account is linked to an ACTIVE employee record
   *  lands after signing in: the KPI dashboard, or straight into My
   *  Workforce for the punch.
   *
   *  Tenant config, not a product-wide rule (owner correction 2026-09-21:
   *  "this is true for only BIM client not for any other tenant including
   *  demo"). It shipped on 2026-09-10 as one answer for every WFM workspace,
   *  which is wrong the moment a workspace has WFM alongside Sales -- an
   *  admin who also happens to have an employee record was sent to the punch
   *  screen instead of their own dashboard.
   *
   *  Applied at LOGIN ONLY, by api/auth/landing. It is deliberately not a
   *  redirect on "/": that is the same key read in two places, and as a
   *  redirect it fired on every single visit -- so an admin who pressed
   *  Dashboard, or landed back on "/" after saving a setting, was bounced
   *  out mid-task (owner, 2026-09-21). A landing page is a thing that
   *  happens once. */
  home_landing: "dashboard" | "my_workforce";
  // Per-event-type email notification toggles. Each fires synchronously
  // from the route that creates the underlying event -- see src/lib/wfm/notify.ts.
  notifications: {
    late_arrival: boolean;             // check-in past shift start+grace -> supervisor
    correction_pending: boolean;       // employee files a correction -> supervisor
    correction_resolved: boolean;      // supervisor approves/rejects it -> employee
    leave_pending: boolean;            // employee files a leave request -> supervisor
    leave_resolved: boolean;           // supervisor approves/rejects it -> employee
    recheck_flagged: boolean;          // supervisor flags a punch/day -> employee
    advance_request_pending: boolean;  // employee files an OT/WFH advance request -> supervisor
    clarification_message: boolean;    // either side posts in a clarification thread -> the other
  };
  /** Push an employee's own phone once they pass a worked-hours threshold, so
   *  they know to punch out (client request, BIM 2026-09-04). Off by default:
   *  it needs VAPID keys on the server AND the employee to have allowed
   *  notifications, so switching it on blindly would promise something that
   *  silently does nothing. `after_hours` is WORKED time, net of breaks --
   *  the same figure the timesheet shows, so the two can never disagree. */
  long_day_alert: {
    enabled: boolean;
    after_hours: number;
  };
  /** Nudge an employee whose BREAK has run long, on their own phone, so a
   *  forgotten break_end doesn't quietly eat their worked hours (client
   *  request, BIM 2026-09-10: "break notifications, standard + custom").
   *
   *  Standard vs custom is one setting, not two features: leaving
   *  `after_minutes` and `message` alone gives every tenant the same standard
   *  reminder, and a tenant whose breaks are genuinely 45 minutes -- or who
   *  wants to say it in their own words, or their own language -- overrides
   *  either. Blank `message` means the standard wording, never a blank push.
   *
   *  Same delivery constraints as long_day_alert: needs VAPID keys server-side
   *  AND the employee to have tapped "Turn on", so it is off by default rather
   *  than promising something that silently does nothing. */
  break_alert: {
    enabled: boolean;
    after_minutes: number;
    message: string;
  };
  /** A start-of-week push telling employees which holidays fall in the next
   *  seven days (client request, BIM 2026-09-10). Reads the same wfm_holidays
   *  rows the monthly summary and the roster already use, so it can never
   *  announce a holiday the timesheet doesn't honour. One digest per employee
   *  per week, and nothing is sent in a week with no holidays in it. */
  holiday_week_alert: {
    enabled: boolean;
  };
  /** Alternate/6-hour Saturday (owner decision 2026-09-09, BIM): every
   *  Saturday is a short day on `short_shift_id`, EXCEPT the 2nd Saturday of
   *  the month, which is a full holiday. Materialized as real data, not a
   *  live rule baked into the shift resolver -- a monthly generator (cron +
   *  an on-demand button on the Roster page) writes ordinary
   *  wfm_roster_assignments rows for the short Saturdays and an ordinary
   *  wfm_holidays row for the 2nd, additively (never overwrites a row a
   *  supervisor already set). Every existing holiday/roster code path (late/
   *  absence, the employee's holiday calendar, ...) then just works, unchanged.
   *  The 2nd-Saturday punch gate (api/wfm/punch/route.ts) is a live date
   *  check, not dependent on the row existing yet, so it can't be bypassed by
   *  the generator simply not having run. */
  saturday_rule: {
    enabled: boolean;
    short_shift_id: string | null;
  };
  // Employment types this tenant actually uses. Was a hardcoded
  // full_time|contractor enum until a tenant needed "Intern" -- now a
  // tenant-editable list. `code` is what employees.employment_type stores and
  // must never be renamed once in use (the label is the editable part); the
  // monthly Excel export groups its sheets by this list, so adding a type
  // adds a sheet rather than silently folding those people into another.
  employment_types: { code: string; label: string }[];
  // Optional punch-type groups shown in the punch-type dropdown. The core
  // four (check in/out, break start/end) are always on. Default off: a tenant
  // that doesn't do overtime or field work shouldn't see the extra options.
  punch_types: {
    ot: boolean;            // ot_in / ot_out  (+ supervisor approval + pay)
    mobile_work: boolean;   // mobile_work_start / _end
    business_trip: boolean; // business_trip_start / _end
  };
  // Flat tenant-wide overtime rate per hour, applied to APPROVED OT minutes
  // (exact minutes, no rounding). 0 = OT hours are tracked but no cost is
  // computed, which is the safe default until a tenant sets a real rate.
  ot_rate_per_hour: number;
  /** Overtime on a day totalling LESS than this many minutes is shown in the
   *  daily detail but not counted: it adds nothing to the OT total or the OT
   *  amount (BIM CR-BIM-001, they set 30). 0 = every approved minute counts,
   *  which is how the product worked before this key existed. A day at or
   *  above the minimum counts in full, not just the part above it. */
  ot_min_minutes: number;
  /** Organise the monthly Excel export per location and, inside each, per
   *  employment type (sheets "<Location> - <Type>"), with a Sl No and a
   *  Category column and the Actual Hrs figure (BIM CR-BIM-001). false = the
   *  per-type sheets the export has always had, byte for byte. */
  payroll_by_location: boolean;
  /** The report's Standard Hrs for a working day, in hours: `saturday` for a Saturday, `weekday` for every other day.
   *  null = the length of the shift, which is how the report worked before this key existed. Report only: late marks
   *  and punch rules keep following the shift. */
  standard_hours: { weekday: number | null; saturday: number | null };
  /** Monthly timesheets only: extra or short time under this many minutes in a day is not counted. 0 = count all. */
  timesheet_min_minutes: number;
  // Employee self-service. Default true = the model every existing tenant
  // runs: employees log in, punch from their own phone, self-enroll their
  // face, and file their own leave/corrections.
  //
  // false (client decision 2026-08-21, for BIM) = a supervisor-managed
  // workforce: employees do NOT punch from their own phone and do NOT
  // self-enroll their face -- attendance happens only at the office kiosk,
  // by face, and enrollment is done for them by a supervisor. Leave and
  // correction stay available to any employee who does hold a login, since a
  // tenant still needs a way to record them; only the punch/enroll
  // self-service is withdrawn. Per-tenant so Vikas/demo are untouched.
  employee_self_service: boolean;
  // How employees sign in to the self-service portal (client decision
  // 2026-08-21). "email" = a real email address, the model every existing
  // tenant uses. "code" = employee code + password, no personal email: the
  // login screen takes the code and signs in against a synthetic internal
  // address minted from it (src/lib/wfm/employeeLogin.ts). Admins and other
  // business users always sign in by email regardless of this setting.
  login_mode: "email" | "code";
  // Let employees sign in to the portal by FACE, as an alternative to their
  // ID/email + password (client decision 2026-08-21). Default false and
  // opt-in: a face match here grants account ACCESS, unlike a kiosk punch
  // where a wrong match is only a bad attendance row -- so login uses a
  // stricter similarity bar than punching, and this is deliberately off until
  // a tenant turns it on. Requires face enrollment (Face punch on) so a
  // template exists to match against. No liveness yet, so treat it as basic
  // face auth (a photo of the employee could sign in) until liveness ships.
  face_login: boolean;
  // Passkey (WebAuthn) sign-in: the employee's own phone biometric -- real
  // Face ID / fingerprint -- unlocks a device-held key; we store only the
  // public half, so no biometric data ever reaches the server and photos
  // can't spoof it. Off by default like every new login surface.
  passkey_login: boolean;
  /** Project billing (WFM_PROJECT_COSTING.md §11): what an hour on a project
   *  is charged and what it costs. Three rungs, most specific wins --
   *  wfm_projects.bill_rate > the person's employment type > the workspace
   *  default -- mirroring attribution so there is one mental model. */
  costing: WfmCostingConfig;
  /** Rule overrides per employment-type CODE (docs/design/wfm-rules-by-type.md). Only custom rows are stored; a type
   *  with no entry, or a row left out, follows the workspace value above. Resolved by rulesFor()/leaveRuleFor()
   *  in src/lib/wfm/typeRules.ts, never read directly at an enforcement point. */
  type_rules: Record<string, WfmTypeRules>;
};

export type WfmTypeRules = {
  /** "YYYY-MM-DD", workspace-local. The rules below apply to days ON or AFTER this date; earlier days keep the
   *  workspace values, so a saved rule never rewrites a past day or month (owner 2026-11-03). Written by the Settings
   *  screen on a type's first Apply and by the BIM SQL; absent = no date restriction. */
  effective_from?: string;
  /** Keyed by wfm_leave_types.id. off = not offered to this type; unpaid = recorded, every day counts as unpaid;
   *  paid = the first `paid_days_per_month` days a month are paid (0 = unpaid). Absent = the leave type's own rule. */
  leave?: Record<string, { mode: "off" } | { mode: "unpaid" } | { mode: "paid"; paid_days_per_month: number }>;
  /** [] = none: every weekday is a working day. Absent = WfmConfig.week_off_days. */
  week_off_days?: number[];
};

export type WfmCostingConfig = {
  /** Charged per hour when neither the project nor the employment type sets
   *  one. 0 = billing not set up: a preview refuses to raise an invoice at a
   *  zero rate rather than sending a customer a free invoice. */
  default_bill_rate: number;
  /** What an hour costs the business (margin). Internal: shown to admins on
   *  the preview, never on an invoice and never on the API -- the same rule
   *  as products.cost_price. */
  default_cost_rate: number;
  /** Rung 2, keyed by employment-type CODE (WfmConfig.employment_types). */
  rates_by_employment_type: Record<string, { bill?: number; cost?: number }>;
  /** Days from the draft to its due date. */
  due_days: number;
  /** Draft an invoice for every account-linked project with unbilled hours
   *  on the first of each month (GitHub Actions, not a Vercel cron -- see
   *  .github/workflows/wfm-project-invoices.yml). Off by default: a draft
   *  nobody asked for is a surprise in the Invoices list. */
  auto_draft_monthly: boolean;
};

export const DEFAULT_WFM_COSTING: WfmCostingConfig = {
  default_bill_rate: 0,
  default_cost_rate: 0,
  rates_by_employment_type: {},
  due_days: 30,
  auto_draft_monthly: false,
};

/** Seed list for tenants that have never edited their employment types --
 * exactly the two values the old hardcoded enum allowed, so existing rows
 * stay valid. */
export const DEFAULT_EMPLOYMENT_TYPES: { code: string; label: string }[] = [
  { code: "full_time", label: "Full-time" },
  { code: "contractor", label: "Contractor" },
];

export const DEFAULT_WFM_CONFIG: WfmConfig = {
  timezone: "Asia/Kolkata",
  deduct_breaks: true,
  late_marks_per_half_day: 3,
  leave_carry_forward: false,
  selfie_retention_days: 90,
  face_verification_mode: "off",
  face_punch: "off",
  week_off_days: [0],
  home_landing: "dashboard",
  geofence_mode: "flag",
  require_location: false,
  selfie_mode: "shift",
  notifications: {
    late_arrival: false,
    correction_pending: true,
    correction_resolved: true,
    leave_pending: true,
    leave_resolved: true,
    recheck_flagged: true,
    advance_request_pending: true,
    clarification_message: true,
  },
  long_day_alert: { enabled: false, after_hours: 9 },
  break_alert: { enabled: false, after_minutes: 30, message: "" },
  holiday_week_alert: { enabled: false },
  saturday_rule: { enabled: false, short_shift_id: null },
  employment_types: DEFAULT_EMPLOYMENT_TYPES,
  punch_types: { ot: false, mobile_work: false, business_trip: false },
  ot_rate_per_hour: 0,
  ot_min_minutes: 0,
  payroll_by_location: false,
  standard_hours: { weekday: null, saturday: null },
  timesheet_min_minutes: 0,
  employee_self_service: true,
  login_mode: "email",
  face_login: false,
  passkey_login: false,
  costing: DEFAULT_WFM_COSTING,
  type_rules: {},
};

// All metric IDs available in the Analytics page.
/** Topics the dashboard's Business news block searches when a tenant has set
 * none of its own. Lives here rather than in lib/data/news.ts because that
 * module is "server-only" and the Settings screen that edits these is a client
 * component -- both sides have to agree on the default or the placeholder
 * lies about what blank means. */
export const DEFAULT_NEWS_TOPICS = ["business news India", "industrial equipment industry"];
export const DEFAULT_NEWS_TOPICS_LABEL = DEFAULT_NEWS_TOPICS.join(", ");

export type AnalyticsMetricId =
  | "accounts" | "contacts" | "assets" | "open_cases" | "work_orders" | "products"
  | "contracts" | "leads" | "technicians"
  | "accounts_by_type" | "lead_funnel" | "assets_by_kind"
  | "quote_trend" | "case_status" | "work_order_status"
  | "technician_availability" | "revenue_overview"
  | "invoices_by_status" | "loaner_availability" | "recent_activity"
  | "account_news" | "business_news"
  | "quote_outcomes" | "quote_overdue" | "quote_source"
  | "pipeline_open_value"
  | "rfq_open"
  | "estimates_open"
  | "inbox_open"
  | "sales_orders_open"
  | "drawings_waiting"
  | "quality_open_ncrs"
  | "sq_pipeline" | "sq_by_status"
  | "abm_targets_engaged"
  | "wfm_attendance_today" | "wfm_night_shift_cost"
  | "wfm_corrections_queue" | "wfm_leave_requests_queue" | "wfm_recheck_queue"
  | "wfm_site_headcount" | "wfm_workforce_composition" | "wfm_leave_taken_by_type"
  | "wfm_project_hours" | "wfm_project_budget" | "wfm_project_billing"
  // The tender edition's dashboard blocks (feature gcc_tender): five KPI tiles, then the stage, closing, won/lost, client, attention, trend,
  // deadline and buy-out blocks. They read AnalyticsData.tender and are not report metrics.
  | "tender_open_pipeline" | "tender_weighted" | "tender_closing_soon" | "tender_win_rate" | "tender_buyout_committed"
  | "tender_by_stage" | "tender_closing_list" | "tender_won_lost" | "tender_by_client" | "tender_attention" | "tender_trend"
  | "tender_deadlines" | "tender_buyout"
  // Project cost-to-complete and profitability (feature project_dashboards): four KPI tiles and three blocks, read from AnalyticsData.projectFinance.
  | "pf_margin_at_risk" | "pf_forecast_margin" | "pf_cost_to_complete" | "pf_billing_behind" | "pf_portfolio" | "pf_cash"
  // D365 insights (feature erp_insights): production orders and item requirements read back from the ERP, read from AnalyticsData.erpInsights.
  | "ei_status" | "ei_late" | "ei_progress" | "ei_by_project" | "ei_due_weeks" | "ei_snapshot"
  // The signed-in person's own daily briefing (assistant). Not a report metric: it is per person, not per workspace.
  | "my_briefing";

// Dashboard layout block — covers native cards and analytics widgets.
// id is a NativeDashBlockId or AnalyticsMetricId string.
// size is an explicit width override; omitted = each block's own sensible default
// (single-stat widgets go compact, everything else goes full width).
export type DashLayoutItem = { id: string; hidden?: boolean; size?: "compact" | "half" | "full" };

// CustomFieldDef — one custom field definition for any object type.
// Stored in tenants.config.custom_fields[objectType][].
export type CustomFieldDef = {
  key: string;       // unique key, e.g. "territory" — value stored as custom_data[key]
  label: string;     // display label, e.g. "Territory"
  type: "text" | "number" | "date" | "select" | "boolean";
  options?: string[]; // only for type = "select"
};

// One node of the tenant's two-level product category tree (see
// TenantConfig.product_categories). code is stable and stored on records;
// name is the renameable display label (src/lib/picklists.ts).
export type ProductCategoryDef = {
  code: string;
  name: string;
  subs: { code: string; name: string }[];
};

/** A tenant's own item type (Settings -> Item types). Custom types never
 *  carry components: only the built-in BOM / kit may (src/lib/products/itemTypes.ts). */
export type CustomItemTypeDef = {
  key: string;
  label: string;
  description?: string;
  stocked: boolean;
  sellable: boolean;
  purchasable: boolean;
};

/** Tenant overrides on the built-in item type list: renames, hidden keys and
 *  added custom types. Absent = the defaults exactly. */
export type TenantItemTypes = {
  labels?: Record<string, string>;
  hidden?: string[];
  custom?: CustomItemTypeDef[];
};

export type QuoteStatusDef = {
  value: string;      // stored in DB, e.g. "draft", "po_received"
  label: string;      // displayed in UI
  color: string;      // hex colour for the pill
  is_initial?: boolean;  // shown as default on new quotes
  is_closed?: boolean;   // quote locked (no edit) when in this status. Purely
                         // a pipeline-position flag -- it says nothing about
                         // win/loss, which is `outcome`'s job (see QuoteOutcome
                         // below). A closed status always requires a decided
                         // (non-"open") outcome; enforced where status is patched.
};

// Default statuses used when tenant has not configured custom ones.
export const DEFAULT_QUOTE_STATUSES: QuoteStatusDef[] = [
  { value: "draft",       label: "Draft",       color: "#3b82f6", is_initial: true },
  { value: "sent",        label: "Sent",        color: "#8b5cf6" },
  { value: "approved",    label: "Approved",    color: "#10b981", is_closed: true },
  { value: "rejected",    label: "Rejected",    color: "#ef4444", is_closed: true },
];

// Opportunity (deal) stages -- Sales Engine Piece B (docs/
// sales-engine-architecture.md §4.1). Same shape as QuoteStatusDef plus a
// probability hint per open stage and the outcome a closed stage implies.
// Tenant-configurable via config.opportunity_stages; these are the
// defaults (owner decision 2026-09-06).
export type OpportunityStageDef = {
  value: string;
  label: string;
  color: string;
  is_initial?: boolean;
  is_closed?: boolean;
  /** 0..100 -- the stored probability while no override/rubric applies. */
  probability_hint?: number;
  /** For a closed stage: the outcome it implies (default won). */
  outcome?: "won" | "lost" | "dropped";
};

export const DEFAULT_OPPORTUNITY_STAGES: OpportunityStageDef[] = [
  { value: "qualify",   label: "Qualify",   color: "#3b82f6", is_initial: true, probability_hint: 20 },
  { value: "propose",   label: "Propose",   color: "#8b5cf6", probability_hint: 50 },
  { value: "negotiate", label: "Negotiate", color: "#f59e0b", probability_hint: 75 },
  { value: "won",       label: "Won",       color: "#10b981", is_closed: true, outcome: "won" },
  { value: "lost",      label: "Lost",      color: "#ef4444", is_closed: true, outcome: "lost" },
];

// Tender stages (GCC tender deals, slice 1, docs/design/gcc-tender-deals.md section 3). Used INSTEAD of
// config.opportunity_stages for a deal that has a row in opportunity_tenders, and only while the platform-admin flag
// `gcc_tender` is on. Fixed in code for slice 1 (a workspace-editable list comes later through `deal_types`). A closed
// stage carries the same `outcome` a standard closed stage does (won / lost / dropped), so win/loss reports keep working.
// Values are deliberately distinct from the standard ones ("lost" is `bid_lost` here) so a stored stage never reads as
// the other board's.
export const DEFAULT_TENDER_STAGES: OpportunityStageDef[] = [
  { value: "received",       label: "Received",       color: "#64748b", is_initial: true, probability_hint: 10 },
  { value: "bid_no_bid",     label: "Bid/No-bid",     color: "#8b5cf6", probability_hint: 15 },
  { value: "estimating",     label: "Estimating",     color: "#3b82f6", probability_hint: 25 },
  { value: "submitted",      label: "Submitted",      color: "#f59e0b", probability_hint: 40 },
  { value: "clarifications", label: "Clarifications", color: "#0ea5e9", probability_hint: 50 },
  { value: "awarded",        label: "Awarded",        color: "#10b981", is_closed: true, outcome: "won" },
  { value: "bid_lost",       label: "Lost",           color: "#ef4444", is_closed: true, outcome: "lost" },
  { value: "no_bid",         label: "No-bid",         color: "#94a3b8", is_closed: true, outcome: "dropped" },
];

// Quote outcome -- the business RESULT, fully independent of pipeline status
// (a status just tracks where the quote sits; a quote can be marked lost
// while still "Sent", ahead of the paperwork catching up). "lost" (actively
// rejected) and "dropped" (went cold, no decision) are kept distinct since
// they mean different things for win-rate reporting. Not tenant-configurable
// -- unlike status, this is a fixed small vocabulary the system reasons about
// directly (invoice conversion gates on "won").
export const QUOTE_OUTCOMES = ["open", "won", "lost", "dropped"] as const;
export type QuoteOutcome = (typeof QUOTE_OUTCOMES)[number];

// Loss Intelligence (0088): why a quote was lost/dropped -- a fixed small
// vocabulary like outcome itself, so the reasons AGGREGATE (dashboard loss
// mix) and the AI can reason over them. The free-text nuance goes in
// loss_note, never into the reason value.
// transport / capacity / scope (0278): jobs WE declined ("regretted"), so the loss mix shows how often transport kills a job.
export const LOSS_REASONS = ["price", "silent", "competitor", "budget", "timing", "transport", "capacity", "scope", "other"] as const;
export type LossReason = (typeof LOSS_REASONS)[number];
export const LOSS_REASON_LABEL: Record<LossReason, string> = {
  price: "Price too high",
  silent: "Went silent",
  competitor: "Chose competitor",
  budget: "Budget cut",
  timing: "Bad timing",
  transport: "We declined: transport makes it unviable",
  capacity: "We declined: no capacity",
  scope: "We declined: outside our scope",
  other: "Other",
};

/** One milestone of a payment-term template: a share of the contract (percent) or a fixed amount, due on a trigger such as "on award". */
export type PaymentTermMilestone = { title: string; basis: "percent" | "fixed"; percent: number | null; fixed_amount: number | null; trigger: string };
/** A named payment schedule the workspace keeps (tenants.config.contract_projects.payment_term_templates). */
export type PaymentTermTemplate = { id: string; name: string; milestones: PaymentTermMilestone[] };

// TenantConfig — full shape of tenants.config JSONB column.
export type TenantConfig = {
  entities: TenantEntity[];
  tax: TenantTaxConfig;
  // GCC tender deals (slice 1b): who may approve a bid / no-bid proposal. `approvers` are user ids chosen in Settings ->
  // Tenders; absent or empty = every workspace admin. `allow_self_approval` (default off) lets a proposer approve their own
  // proposal, for a one-admin workspace. Read through src/lib/tender/approval.ts, never directly.
  // `price_validity_days` (slice 3a, default 180): a supplier or past-project price older than this is shown as stale on a BOQ line and
  // never applied automatically. Read through priceValidityDays() in src/lib/tender/boq/price.ts.
  // `default_markup_pct` (default 15) is the markup on cost a tender deal's Bill of quantities starts "Price all" with; read through defaultMarkupPct().
  // `default_markup_pct` (Costing, default 15): the markup "Award and price" adds to a supplier's cost when the person does not type another.
  // Read through tenderMarkupDefault() in src/lib/tender/costing/rules.ts.
  tender?: { approvers?: string[]; allow_self_approval?: boolean; price_validity_days?: number; default_markup_pct?: number };
  // Contract projects. `margin_floor_pct`: the planned margin under which a project turns amber (red when negative); absent = no floor.
  // `payment_term_templates`: a few named payment schedules (milestones as percent or fixed amount, each with a trigger text) chosen on a
  // tender's Bid tab and copied into the project's billing schedule. Read through src/lib/contractProjects/paymentTerms.ts; Settings > Contract projects.
  // `default_margin_pct` was removed 2026-10-29 (the budget is allocated by people, not guessed); a stored value is ignored.
  contract_projects?: {
    default_margin_pct?: number; margin_floor_pct?: number; payment_term_templates?: PaymentTermTemplate[];
    // Cost and margin (project_dashboards). `finance_visibility`: "everyone" (default: anyone who can open Contract projects) or "granted"
    // (admins, people holding the project_finance workcenter, and a project manager for their own projects). `finance_lights`: the three
    // thresholds behind the health lights. Read through src/lib/projectFinance/settings.ts.
    finance_visibility?: "everyone" | "granted"; finance_lights?: { drop_points?: number; cash_days?: number; late_pct?: number };
  };
  // Site receipt and Site expenses (Settings > Site; read through src/lib/site/config.ts). `pm_limit`: a project manager approves alone up to this
  // amount in the project currency, above it only a cost approver may. `monthly_cap`: a person's approved and waiting total in a month above it is flagged.
  site?: { pm_limit?: number | null; monthly_cap?: number | null };
  // E-invoicing scheme of the workspace (Region pack switch until the pack framework exists, einvoicing_ksa flag).
  // `scheme: null` switches the feature off even with the flag on; an absent key with the flag on means ksa_zatca.
  // `default_doc_type` is what a buyer without a VAT number gets (default simplified).
  einvoicing?: { scheme: "ksa_zatca" | null; default_doc_type?: "standard" | "simplified" };
  // Which quote types are shown in the New Quotation picker. Omitted key = visible.
  quote_type_visibility?: Partial<Record<QuoteTypeId, boolean>>;
  // Analytics metrics the tenant has explicitly hidden on the Analytics page.
  analytics_hidden?: AnalyticsMetricId[];
  // Ordered dashboard layout (native cards + pinned analytics widgets).
  dashboard_layout?: DashLayoutItem[];
  // Custom field definitions per object type (e.g. "account", "contact", "asset").
  custom_fields?: Record<string, CustomFieldDef[]>;
  // Configurable quote pipeline statuses. Falls back to DEFAULT_QUOTE_STATUSES if absent.
  quote_statuses?: QuoteStatusDef[];
  // Opportunity (deal) stages for the Pipeline board (0120). Falls back to
  // DEFAULT_OPPORTUNITY_STAGES if absent.
  opportunity_stages?: OpportunityStageDef[];
  // Product category tree, defined by the tenant in Settings -> Sales config.
  // OOB depth is exactly two levels (category -> sub-categories); absent/empty
  // means the product form falls back to free-text category entry.
  product_categories?: ProductCategoryDef[];
  // Item types for products (renames, hidden, custom). Absent = the built-in
  // list; see src/lib/products/itemTypes.ts.
  item_types?: TenantItemTypes;
  // Which asset fields to print on the quote. Empty/absent = hide the section.
  asset_print_fields?: string[];
  // Quote ID (ref) naming convention. Falls back to DEFAULT_QUOTE_ID_FORMAT if absent.
  quote_id_format?: QuoteIdFormat;
  // Standard Quote number pattern (PDF redesign, slice 1): same shape as quote_id_format, its own series. Absent = SQ-YYYY-NNNN.
  // Tender bids and project quotations never share a series: each has its own pattern, set per workspace in Settings > Company > Numbering.
  standard_quote_id_format?: QuoteIdFormat;
  // Page frame for framed PDFs (PDF redesign, slice 1). Absent = today's output. See PdfDesign.
  pdf_design?: PdfDesign;
  // Words and approval names on the printed purchase order (Settings > PDF documents). Read through resolvePoPrint.
  po_print?: PoPrintSettings;
  // Revision history (PDF redesign, slice 2): per object, off unless a workspace turns it on. On = issuing a Standard Quote writes an
  // immutable revision, an issued quote is read-only and "Revise" reopens it as the next revision.
  revisions?: { standard_quote?: boolean };
  // Sidebar nav items the tenant admin has hidden — tenant-wide, applies to every
  // user/device, not a personal per-browser preference.
  nav_hidden_hrefs?: string[];
  // Order of items inside a menu group: listed hrefs come first in this order, the rest keep their NAV order after them.
  // Lets a workspace put its starting point first without touching NAV (see orderNavItems in lib/navVisibility.ts).
  nav_order_hrefs?: string[];
  // A workspace's own words for a won Standard Quote, e.g. { accepted: "Awarded", accept_action: "PO received" }. Missing = "Accepted" / "Mark accepted".
  standard_quote_terms?: { accepted?: string; accept_action?: string };
  // A workspace's own contract-project tabs, in order (ids: overview, boq, budget, wbs, drawings, costing, items, buyout, site-receipts,
  // site-expenses, variations, invoicing, forecast, revisions, handover, activity), plus label overrides. Missing = every tab it is entitled to.
  // "boq" exists only through this list. A listed tab still needs its own feature and access.
  contract_project_tabs?: string[];
  contract_project_tab_labels?: Record<string, string>;
  // Cost lives in the ERP: the project header and Overview show the contract value only, no budget or margin.
  contract_project_hide_budget?: boolean;
  // The workspace does not approve project budgets: no "Ask for approval" or approval status on a project.
  contract_project_no_approval?: boolean;
  // "drawings": what happens after the award, on one short path (src/lib/contractProjects/flow.ts): the BOQ comes from the quote, drawings hang on
  // its lines, a push to the ERP adds the item requirement, approvals are optional, and the project has three stages. Budget, costing and item
  // tabs are not shown. Needs migration 0280. Missing = the full project record.
  contract_project_flow?: "drawings";
  // The home screen a workspace gets instead of the classic dashboard (platform-admin only, set in the database, never by a workspace admin).
  // "drawing_to_site": the drawing-to-site desk (src/lib/home/preset.ts); it also needs contract_projects, drawing_register and erp_insights on.
  home?: { preset?: "drawing_to_site" };
  // Tenant-wide appearance defaults. Accent colour is NOT here — tenants.accent_color
  // (a real top-level column, editable by both platform admin and tenant admin) is
  // the single source of truth for that; a second accent setting here would always
  // be silently overridden by it, which is exactly the bug this fixes.
  appearance?: {
    compact_sidebar?: boolean;
    /** The tenant's visual direction, via CSS custom properties (globals.css
     * `[data-theme=...]` blocks): "classic" (the original dark-navy sidebar),
     * "modern" (Structured Enterprise: denser cards, sharper borders,
     * navy+gold sidebar -- the default for newly created tenants, see POST
     * /api/admin/tenants), or "nextgen" (flat Attio/Linear-class chrome with
     * a per-browser dark-mode toggle). Chosen by the CLIENT's own admin in
     * Settings -> General -> Appearance; the platform admin only sets the
     * starting value at provisioning (TenantEditor.tsx). Retired directions
     * ("modern2" Lightning-blue, "modern3" Fluent) may still be stored on
     * older tenants -- useUiTheme() degrades them to "modern". "nextgen2"
     * is the 3-layer structural variant of nextgen (identity moved to the
     * top bar, sidebar footer dropped) -- it shares all of nextgen's CSS
     * tokens; useUiTheme() folds it into "nextgen" the same way, and
     * useIsNextgen3Layer() is the separate hook for the structural bit.
     * "enterprise" (owner request 2026-08-24) is nextgen's light content
     * with a dark navy sidebar -- also folds into "nextgen" for behaviour;
     * useIsEnterpriseSidebar() is its structural hook, same pattern. Unlike
     * "nextgen2" it carries no feature-flag gate -- any tenant can pick it.
     * "spectacular" (owner request 2026-09-19) is nextgen's structure with a
     * softer, bluer, rounder palette taken from an Able Pro dashboard
     * reference -- folds into "nextgen" for behaviour like the two above,
     * with useIsSpectacular() as its structural hook. Light only: a
     * workspace that toggles dark gets nextgen's own dark mode.
     * "spectacular_purple" (owner request 2026-09-20) is the SAME direction
     * in a lilac/violet palette taken from a second reference -- structure,
     * band, filled tiles and every rule are shared; only the hue-carrying
     * tokens differ, so it rides the same useIsSpectacular() hook and the
     * same spectacular_theme flag, distinguished by useSpectacularVariant().
     * Two palettes of one theme, not two themes. */
    ui_theme?: "classic" | "modern" | "nextgen" | "nextgen2" | "enterprise" | "spectacular" | "spectacular_purple";
    /** Three pieces of Nova/Enterprise chrome a plain-nextgen workspace can
     * switch on for itself (owner decision 2026-09-06). Each was previously
     * reachable only by adopting a whole theme behind a platform-admin flag
     * ("nextgen2" for the first two, "enterprise" for the third), which meant
     * a tenant who wanted the command palette also got the entire Nova
     * experiment. These are the individual switches, tenant-admin owned, in
     * Settings -> General -> Appearance, all default false and all ignored
     * unless ui_theme resolves to nextgen.
     *
     * Deliberately NOT a widening of the Nova gate: the experimental Nova
     * surfaces (engagement layer, Account 360 drawer, Nova sidebar and inbox)
     * stay on useIsNextgen3Layer() and remain unreachable without the
     * platform-admin flag. See useTopBarIdentity/useCommandPalette. */
    /** Sign-in identity moves from the sidebar footer to the top-right. */
    top_bar_identity?: boolean;
    /** Ctrl/Cmd+K opens the command palette instead of focusing search. */
    command_palette?: boolean;
    /** Dark navy left rail against the light content area -- the
     * "Enterprise" look, without the enterprise_theme flag. */
    navy_sidebar?: boolean;
    /** Nova's own accent hue (owner decision 2026-08-24, superseding the
     * earlier "fixed identity, never tenant-derived" call): a hex string that
     * replaces Nova's default pink (#E84393) everywhere Nova derives its
     * signature colour -- tab underline, command-bar glow, gradient midpoint.
     * Deliberately its OWN field, not aliased to tenants.accent_color (see
     * the comment above this object) -- Nova's accent and the classic/
     * nextgen chrome's accent are independent choices; a tenant can run a
     * blue classic theme and a pink Nova theme, or vice versa. Absent/empty
     * = the default pink; consumed via a CSS custom-property fallback
     * (`var(--nova-accent-color, #E84393)` in globals.css), never hardcoded
     * in a component. */
    nova_accent_color?: string;
    /** Spectacular's own colours, chosen by the workspace (owner request
     *  2026-09-21: "option to change colors in spectacular theme including
     *  mix colors"). The shell is a two-stop gradient, so `from` and `to`
     *  ARE the mix -- a single hue would have made the shell flat, which is
     *  the one thing the palette was never allowed to be.
     *
     *  Every value is consumed through a CSS custom-property fallback
     *  (`var(--spec-shell-from, #2A1259)`), so an unset or partly-set
     *  workspace renders the shipped violet exactly. Each is rendered into a
     *  raw <style> tag by (app)/layout.tsx and is therefore validated as a
     *  strict #rrggbb hex on the way in, same as nova_accent_color above --
     *  an unvalidated string here is a stored-injection vector. */
    /** Which dashboard a workspace opens on (owner request 2026-09-21: "2
     *  versions of dashboard -- 1. with generic info like the artifact,
     *  2. user can mix and match with adaptation").
     *
     *  "curated" renders a fixed, ordered set of blocks -- the composition
     *  from the design board -- and ignores the saved layout entirely, so it
     *  cannot come up empty or half-configured. "adaptive" is the existing
     *  behaviour: the tenant/role/personal layout, Adapt and My layout.
     *
     *  This is the DEFAULT, not a lock: the dashboard header carries a switch
     *  between the two, and switching does not touch anyone's saved layout --
     *  it is still there when they switch back. Unset resolves to "curated"
     *  on Spectacular (the theme the board was drawn for) and "adaptive"
     *  everywhere else, so no existing workspace's dashboard changes. */
    dashboard_mode?: "curated" | "adaptive";
    /** Workspace default for the dashboard look of a workspace with `features.gcc_tender` (docs/design/tender-desk.md). A person's own choice
     *  (cookie bpm_tender_desk) wins over it; unset reads as "bold". */
    tender_desk_style?: "bold" | "control";
    /** The "Rich" look (docs/design/rich-ui.md): a calmer, larger re-skin of Nova. Inert unless ui_theme is "nextgen2" AND
     *  features.next_experience is on AND this is true -- see isRichTenant(). A workspace admin on a Nova tenant switches it
     *  in Settings, Appearance; unset reads as off. */
    rich_ui?: boolean;
    spectacular_colors?: {
      shell_from?: string;
      shell_to?: string;
      accent?: string;
    };
  };
  // On-demand push to an external system (e.g. an ERP's webhook receiver) --
  // a rep clicks "Push to ERP" on a record; distinct from (and simpler than)
  // the automatic event-driven Webhooks integration, which is still Coming
  // Soon. webhook_secret signs each push (HMAC-SHA256) so the receiver can
  // verify it actually came from BPMSquare. webhook_url/webhook_secret
  // remain the tenant's single DEFAULT endpoint -- unchanged, still used
  // whenever a record's owning coverage doesn't specify one. `endpoints` is
  // the multi-ERP addition (Coverage, 2026-08-26): named additional
  // targets a coverage row can route to via its erp_endpoint_id (a
  // client-generated id, matched against endpoints[].id -- not a DB fk,
  // since these live in config jsonb like the default pair already did).
  // Integration middleware rules and selections (no secrets): which outcomes
  // go to the ERP, automatic or manual, and what fence / estimate data leaves
  // with them. Stored as the admin saved it; read through parseRules().
  integration_middleware?: import("@/lib/middleware/types").StoredMiddlewareConfig;
  // Webhooks library: the record buttons (object type -> the id of the Call webhook
  // it sends to). The id is tenant-verified when written and again when fired.
  webhooks_library?: { record_buttons?: { accounts?: string | null } };
  integration_push?: {
    webhook_url?: string;
    webhook_secret?: string;
    endpoints?: { id: string; name: string; webhook_url: string; webhook_secret: string }[];
  };
  // WFM module settings (only meaningful when features.wfm is on). Absent
  // keys fall back to DEFAULT_WFM_CONFIG.
  wfm?: Partial<WfmConfig>;
  // Account 360 drawer: which built-in cards show, in what order, plus the
  // tenant's own external source cards. Absent = every built-in card, default
  // order, no external sources.
  account_360?: Account360Config;
  // Buildings and element codes of contract projects (migration 0253): the element-code pattern, the code length, the quantity tolerance and
  // the words for the WBS levels. Read through resolveElementsSettings() in src/lib/elements/types.ts, never directly.
  contract_elements?: ContractElementsConfig;
  // The rule set of "Create items and BOM" on a contract project (released drawing element -> finished item, components, route proposal). Read through
  // resolveConfig() in src/lib/elementItems/config.ts; the starting set comes from the workspace's extension (elementItemDefaults), never from here.
  element_items?: ElementItemConfig;
  // The Production plan's working days, closed days and hollow-core type codes. Read through resolvePlanSettings() in src/lib/productionPlan/rules.ts;
  // the starting values come from the workspace's extension (productionPlanDefaults).
  production_plan?: { workingDays?: number[]; closedDays?: string[]; hollowCoreTypes?: string[] };
  // Settings > Quality, read through resolveQualitySettings() in src/lib/quality/settings.ts.
  quality?: {
    stages?: import("@/lib/quality/types").QualityStage[];
    holdOnFailedTest?: boolean;
    ncrChain?: { label: string; user_ids?: string[] }[];
    rfiCodes?: { code: string; label: string; accepts: boolean }[];
    departments?: string[];
    causes?: string[];
  };
  /** Dashboard blocks that carry their own content rather than the tenant's
   * data (owner request 2026-09-20: "if the client is not using the system
   * there is no data to represent"). Both default OFF and are set by a
   * WORKSPACE ADMIN for everyone -- the owner's call over per-user blocks or
   * blocks that vanish once real data arrives, so what the team sees on the
   * dashboard stays one decision rather than drifting per person.
   *
   * When on, the block is forced visible in the resolved layout even if a
   * saved layout has it hidden; that is what "always on" means here. It can
   * still be reordered and resized like any other block. */
  dashboard_extras?: {
    /** Topic-based headlines. Has content on day one, unlike account_news,
     * which needs accounts to search on. */
    business_news?: boolean;
    /** Rotating product tips (src/lib/dashboardTips.ts). */
    product_tips?: boolean;
    /** Search terms for business_news. Empty/absent uses
     * DEFAULT_NEWS_TOPICS. Max 4 are fetched. */
    news_topics?: string[];
  };
  // Email output channel (owner requirement 2026-09-06, modelled on SAP C4C's
  // Email and Fax Settings). "partners" sends to the address on the account,
  // contact or employee record; "redirect" sends EVERY outbound email from
  // any transaction to the one address here instead, subject-tagged with the
  // intended recipient. A demo workspace (tenants.is_demo) is always in
  // redirect mode regardless of this value -- see src/lib/emailOutput.ts --
  // so no test document can ever reach a real customer. Absent = partners.
  email_output?: EmailOutputConfig;
  // Currency every money figure is shown, printed and emailed in
  // (src/lib/currency.ts). Absent = INR, exactly what every tenant saw before
  // the setting existed. Set in Settings → Currency (admin).
  currency?: CurrencyCode;
  // BPMSquare Pricing (docs/pricing-engine-architecture.md §17). Absent keys
  // read as the defaults in src/lib/pricing/documents.ts.
  pricing?: PricingConfig;
  // RFQ (0128, docs/rfq-architecture.md). Absent keys read as RFQ_DEFAULTS
  // in src/lib/rfq/types.ts.
  rfq?: RfqConfig;
  // Marketing platform (docs/marketing-platform-architecture.md 10). Absent
  // keys read as the defaults in src/lib/marketing/config.ts.
  marketing?: MarketingConfig;
  // WhatsApp marketing (docs/shells/whatsapp-shell.md). Nothing secret lives
  // here: credentials are encrypted on whatsapp_identities (0186). On a demo
  // workspace a send goes to redirect_number, or is logged as a dry run.
  whatsapp?: { redirect_number?: string; weekly_cap?: number };
  // Process Design Studio allowance (docs/process-design-studio-architecture.md
  // section 6.3), set by a platform admin on the tenant page. Absent keys read as
  // the defaults in src/lib/studio/caps.ts.
  process_studio?: ProcessStudioConfig;
  // Newsletter Studio brand kit (docs/newsletter-studio-architecture.md 2.2),
  // validated by src/lib/newsletter/brandKit.ts. Absent = derived defaults.
  brand_kit?: BrandKit;
  // Newsletter Studio AI allowance, set by a platform admin like process_studio's.
  newsletter_studio?: { monthly_token_budget?: number };
  // The in-app assistant's monthly allowance (docs/nova-assistant-architecture.md section 6). Read since S1;
  // the platform-admin field that writes it arrives with S4, until then absent = DEFAULT_MONTHLY_TOKEN_BUDGET.
  ai_assistant?: {
    monthly_token_budget?: number;
    // The workspace's own policy: true keeps every call that leaves for the internet (web research) switched off,
    // whatever the platform flag says.
    block_external_calls?: boolean;
  };
  // Company analysis (docs/design/account-analysis.md 4): the daily ceiling on web analyses for the whole workspace,
  // the fit rubric's weights and the workspace's own size band in staff. Absent keys read as the defaults in
  // src/lib/analysis/budget.ts and fit.ts.
  company_analysis?: {
    daily_limit?: number;
    fit_weights?: Partial<Record<"industry" | "coverage" | "size" | "topic" | "customer" | "notInMarket" | "risk", number>>;
    size_band?: { min?: number; max?: number };
  };
};

/** A topic a person can agree to or refuse separately ("Offers", "Events"). */
export type MarketingTopic = {
  /** Stable key stored in the consent ledger. Never reused for another meaning. */
  key: string;
  label: string;
  /** One plain line saying what the topic covers. */
  hint: string;
};

export type MarketingConfig = {
  /** The topics offered. Absent = the four defaults. */
  topics?: MarketingTopic[];
  /**
   * What applies to a person with no ledger entry, per jurisdiction.
   * Absent or missing a key = "consent_required" (strict). The owner has not
   * chosen a permissive default for any jurisdiction; only an admin can.
   */
  consent_defaults?: Partial<Record<"SA" | "AE" | "QA" | "KW" | "OM" | "BH" | "IN" | "EU" | "other", "consent_required" | "existing_customer">>;
  /** The lead-scoring rubric (src/lib/marketing/scoring.ts). Absent = DEFAULT_RUBRIC. */
  scoring?: ScoringRubric;
  /**
   * Whether a newsletter carries an open-tracking pixel. Absent or false = no
   * pixel in the HTML at all (owner decision 2026-10-19: opens are unreliable
   * and need a lawful basis in the Gulf; clicks are tracked, opens are not).
   */
  track_opens?: boolean;
  /**
   * How fast a salesperson must pick up a lead that is ready for sales.
   * Absent = one working day, Sunday off (src/lib/marketing/leads/timing.ts).
   * `weekly_off` is 0 = Sunday ... 6 = Saturday.
   */
  lifecycle?: {
    sla_business_days?: number;
    weekly_off?: number[];
    /** Create a lead by itself when a person with no open lead reaches the Engaged (Warm) band. Absent or false = off. */
    auto_create_leads?: boolean;
    /** People (user ids) handed a ready lead, in turn, when Coverage matches nothing. Absent or empty = the oldest admin. */
    fallback_user_ids?: string[];
    /** Who hears about an overdue lead, in the Nova inbox. Absent = nobody. */
    overdue_notify?: { owner?: boolean; team_lead?: boolean };
  };
  /**
   * Where this workspace is based. Decides the default of "Ask the person to confirm by email" on a form
   * (on for the EU, off elsewhere); a form can always override it.
   */
  consent?: { jurisdiction?: "SA" | "AE" | "QA" | "KW" | "OM" | "BH" | "IN" | "EU" | "other" };
  /** Journey safety limits (src/lib/marketing/journeys/safety.ts). Absent keys read as the defaults there. */
  journey_limits?: {
    /** Most journey emails one person gets in a day. Default 1. */
    max_per_day?: number;
    /** Local hour sending stops and starts again. Defaults 20 and 8. */
    quiet_from_hour?: number;
    quiet_to_hour?: number;
    /** 0 = Sunday ... 6 = Saturday. Default [5] (Friday). */
    off_weekdays?: number[];
    /** An open case older than this many days pauses promotional steps. Default 30. */
    trouble_case_days?: number;
    /** Turning a journey on that would enrol more people than this asks first. Default 200. */
    blast_radius?: number;
  };
};

/** The Newsletter Studio brand kit (docs/newsletter-studio-architecture.md 2.2): set once by an admin, used by every design. */
export type BrandKit = {
  /** Public image URL; absent = the workspace logo (tenants.logo_url). */
  logo_url?: string;
  /** Strict #rrggbb. */
  primary?: string;
  secondary?: string;
  text?: string;
  /** Key of an email-safe font pairing (src/lib/newsletter/types.ts FONT_PAIRINGS). */
  font_pairing?: string;
  /** Footer address lines, one per line. */
  footer_address?: string;
  social_links?: { label: string; url: string }[];
  /** Spoken tone used by AI drafts and translations. */
  tone?: "formal" | "warm";
};

export type ProcessStudioConfig = {
  /** Client messages one study may hold before the chat stops (default 40). */
  max_messages_per_study?: number;
  /** AI tokens (input + output) this workspace may use per calendar month across studies. */
  monthly_token_budget?: number;
};

export type RfqMailMode = "platform" | "mailbox";
export type RfqConfig = {
  /** How RFQ email travels. "platform": BPMSquare's own sender, and replies
   *  come back to a signed reply-to address on the inbound domain.
   *  "mailbox": the tenant's own mailbox (the Gmail or Mail server connector)
   *  -- sent over SMTP, replies read from its inbox by the poller. */
  mail_mode?: RfqMailMode;
  /** Which connected mailbox "mailbox" mode uses: "gmail" or "mail_server". */
  mailbox_connector?: "gmail" | "mail_server";
  /** Days a supplier gets to reply; sets respond_by on a new RFQ. */
  default_response_days?: number;
  /** Reminders before/after respond_by, at most this many per supplier. */
  max_reminders?: number;
  /** Days the reply link keeps working after respond_by. */
  link_grace_days?: number;
  /** Text printed under the line table on every RFQ to suppliers. */
  terms?: string;
  /** Attach the printable RFQ (PDF) to each request email. Default on. */
  attach_pdf?: boolean;
  /** Days after which a supplier answer with no validity date of its own is stale on the comparison (amber, never the lowest valid
   *  price). Default 180, clamped 30..730. */
  price_valid_days?: number;
};

export type PricingConfig = {
  /** How long stored pricing contexts (pricing_documents) are kept before
   *  the daily retention job purges them. Default 180, clamped 7..3650. */
  retention_days?: number;
  /** Which Price Book a line goes to (src/lib/pricing/routing.ts): ordered
   *  rules on context attributes, first match wins, default book last. */
  routing?: {
    rules?: { attribute: string; value: string; area: string }[];
    default_area?: string;
  };
  /** Whether the quote-line pricing trace shows the actual rate/formula and
   *  the values it was evaluated against (e.g. "610 x 500 = 3,05,000"), not
   *  just which rule matched. Absent/undefined reads as ON -- explainability
   *  is the trust-building default; a tenant turns it off only if the extra
   *  detail is noise for their reps. Test & Trace (the admin/config tool)
   *  always shows full detail regardless of this flag. */
  trace_detail?: boolean;
};

export type EmailOutputMode = "partners" | "redirect";
export type EmailOutputConfig = {
  mode: EmailOutputMode;
  /** The single internal inbox everything lands in under "redirect". */
  redirect_to: string;
};

// Account 360 — an external source the tenant plugged in (an ERP, a
// finance system, a data-enrichment API). The drawer fetches the URL
// server-side and maps a few JSON paths onto a card, so adding a source is
// configuration, not code. auth_value is a SECRET: it is redacted for
// non-admins at the TenantProvider boundary (redactTenantForRole) exactly
// like the integration-push webhook secret.
export type Account360SourceDef = {
  id: string;
  title: string;
  /** https URL. Tokens substituted from the account: {account_id} {account_ref}
   *  {account_name} {gstin} {city} {email} — each URL-encoded. */
  url: string;
  auth_header?: string;
  auth_value?: string;
  /** Optional dot path to an object inside the response to read fields from. */
  root_path?: string;
  /** JSON paths (dot/bracket) mapped to labelled values on the card. */
  fields: { label: string; path: string }[];
  enabled: boolean;
};

export type Account360Config = {
  /** Built-in card ids the tenant switched off. */
  hidden_cards?: string[];
  /** Built-in card ids in the tenant's preferred order; unlisted ones keep
   *  their registry order after these. */
  card_order?: string[];
  sources?: Account360SourceDef[];
};

// QuoteIdFormat — per-tenant Quote ID naming convention.
// Supported template tokens: {PREFIX} {YYYY} {YY} {MM} {SEQ}
export type QuoteIdFormat = {
  template: string;
  prefix: string;
  seq_digits: number;
  reset: "yearly" | "never";
};

export const DEFAULT_QUOTE_ID_FORMAT: QuoteIdFormat = {
  template: "{PREFIX}-{YYYY}-{SEQ}",
  prefix: "QT",
  seq_digits: 4,
  reset: "yearly",
};
