import type { AnalyticsMetricId, TenantFeatures } from "@/lib/constants";

/**
 * ANALYTICS_META / isAnalyticsId used to live in DashboardLayout.tsx (a
 * "use client" file). That worked for client callers (NovaStream,
 * NovaAdaptDrawer) but broke at runtime for server callers -- page.tsx and
 * lib/nova/streamLayout.ts both call isAnalyticsId() as a plain function,
 * and Next's RSC runtime turns every export of a "use client" module into
 * a client reference that can only be RENDERED, not invoked directly, from
 * server code ("Attempted to call isAnalyticsId() from the server but
 * isAnalyticsId is on the client" -- the exact crash this file fixes).
 * `tsc`/`next build` don't catch this; it only surfaces at request time.
 *
 * This file has no "use client" and no JSX, so it's safe to import from
 * both sides of the boundary. renderWidget() stays in DashboardLayout.tsx
 * (it returns JSX built from client-only pieces) -- only the plain
 * data/logic moved here.
 */
export const ANALYTICS_META: Record<AnalyticsMetricId, { label: string; feature?: keyof TenantFeatures }> = {
  // Core-module widgets carry their module's 0067 flag -- previously only
  // the optional-module widgets (amc/leads/invoices/wfm) were gated.
  accounts:                { label: "Accounts",         feature: "accounts" },
  contacts:                { label: "Contacts",         feature: "contacts" },
  assets:                  { label: "Assets",           feature: "assets" },
  products:                { label: "Products",         feature: "products" },
  open_cases:              { label: "Open cases",       feature: "cases" },
  work_orders:             { label: "Work orders",      feature: "work_orders" },
  contracts:               { label: "AMC contracts",    feature: "amc" },
  leads:                   { label: "Leads",            feature: "leads" },
  technicians:             { label: "Technicians",      feature: "technicians" },
  accounts_by_type:        { label: "Accounts by type", feature: "accounts" },
  lead_funnel:             { label: "Lead funnel",      feature: "leads" },
  assets_by_kind:          { label: "Assets by kind",   feature: "assets" },
  quote_trend:             { label: "Quote pipeline",   feature: "quotations" },
  case_status:             { label: "Case status",      feature: "cases" },
  work_order_status:       { label: "Work order status", feature: "work_orders" },
  technician_availability: { label: "Technician availability", feature: "technicians" },
  revenue_overview:        { label: "Revenue overview", feature: "invoices" },
  invoices_by_status:      { label: "Invoices by status", feature: "invoices" },
  loaner_availability:     { label: "Loaner availability", feature: "assets" },
  recent_activity:         { label: "Recent activity (analytics)" },
  account_news:            { label: "Client news",      feature: "accounts" },
  // No `feature`: this one reads no tenant data at all, so there is no module
  // to gate it on. Whether it appears is config.dashboard_extras.business_news.
  business_news:           { label: "Business news" },
  quote_outcomes:          { label: "Quote won/lost value", feature: "quotations" },
  quote_overdue:           { label: "Quote overdue",    feature: "quotations" },
  quote_source:            { label: "Quote source (cases vs standalone)", feature: "quotations" },
  pipeline_open_value:     { label: "Pipeline (open deals)", feature: "pipeline" },
  rfq_open:                { label: "RFQs (open / to award)", feature: "rfq" },
  estimates_open:          { label: "Estimates (draft / quoted)", feature: "estimator" },
  inbox_open:              { label: "Inbox (unhandled / reply time)", feature: "inbox" },
  sales_orders_open:       { label: "Sales orders (to confirm / open)", feature: "sales_orders" },
  drawings_waiting:        { label: "Drawings (waiting for release)", feature: "drawing_register" },
  quality_open_ncrs:       { label: "Quality (open NCRs)", feature: "quality" },
  sq_pipeline:             { label: "Standard quotes (open / accepted)", feature: "standard_quotes" },
  sq_by_status:            { label: "Standard quotes by status", feature: "standard_quotes" },
  abm_targets_engaged:     { label: "ABM (targets engaged)", feature: "abm" },
  wfm_attendance_today:    { label: "Attendance by site (today)", feature: "wfm" },
  wfm_night_shift_cost:    { label: "Night shift cost (today)",   feature: "wfm" },
  wfm_corrections_queue:    { label: "Corrections queue",          feature: "wfm" },
  wfm_leave_requests_queue: { label: "Leave requests queue",       feature: "wfm" },
  wfm_recheck_queue:        { label: "Recheck requests queue",     feature: "wfm" },
  wfm_site_headcount:       { label: "Headcount by site",          feature: "wfm" },
  wfm_workforce_composition:{ label: "Workforce composition",      feature: "wfm" },
  wfm_leave_taken_by_type:  { label: "Leave taken by type (YTD)",  feature: "wfm" },
  wfm_project_hours:        { label: "Hours by project (this month)", feature: "wfm_projects" },
  wfm_project_budget:       { label: "Project budget burn",           feature: "wfm_projects" },
  wfm_project_billing:      { label: "Project billing (this month)",  feature: "wfm_projects" },
  // The tender edition (gcc_tender): five tiles and eight blocks, all read from AnalyticsData.tender.
  tender_open_pipeline:     { label: "Tenders: open pipeline",       feature: "gcc_tender" },
  tender_weighted:          { label: "Tenders: weighted by chance",  feature: "gcc_tender" },
  tender_closing_soon:      { label: "Tenders: closing in 14 days",  feature: "gcc_tender" },
  tender_win_rate:          { label: "Tenders: win rate",            feature: "gcc_tender" },
  tender_buyout_committed:  { label: "Tenders: buy-out committed",   feature: "gcc_tender" },
  tender_by_stage:          { label: "Tenders: pipeline by stage",   feature: "gcc_tender" },
  tender_closing_list:      { label: "Tenders: bids closing soonest", feature: "gcc_tender" },
  tender_won_lost:          { label: "Tenders: won and lost by month", feature: "gcc_tender" },
  tender_by_client:         { label: "Tenders: open value by client", feature: "gcc_tender" },
  tender_attention:         { label: "Tenders: needs you today",     feature: "gcc_tender" },
  tender_trend:             { label: "Tenders: open pipeline trend", feature: "gcc_tender" },
  tender_deadlines:         { label: "Tenders: bid deadlines",       feature: "gcc_tender" },
  tender_buyout:            { label: "Tenders: buy-out against budget", feature: "gcc_tender" },
  // Project cost-to-complete and profitability (docs/design/pcbs-project-dashboards.md): in no default layout; a workspace adds them in Adapt.
  pf_margin_at_risk:        { label: "Projects: margin at risk",     feature: "project_dashboards" },
  pf_forecast_margin:       { label: "Projects: forecast margin",    feature: "project_dashboards" },
  pf_cost_to_complete:      { label: "Projects: cost to complete",   feature: "project_dashboards" },
  pf_billing_behind:        { label: "Projects: behind on billing",  feature: "project_dashboards" },
  pf_portfolio:             { label: "Projects: health and margin",  feature: "project_dashboards" },
  pf_cash:                  { label: "Projects: billing plan and cash", feature: "project_dashboards" },
  // D365 insights (docs/design/pcbs-d365-insights-2026-12-07.md): in no default layout; a workspace adds them in Adapt. Read from the read-back tables, never the ERP.
  ei_status:                { label: "Production orders by status",   feature: "erp_insights" },
  ei_late:                  { label: "Late production orders",        feature: "erp_insights" },
  ei_progress:              { label: "Requested and produced",        feature: "erp_insights" },
  ei_by_project:            { label: "Production orders by project",  feature: "erp_insights" },
  ei_due_weeks:             { label: "Due in the next 8 weeks",       feature: "erp_insights" },
  ei_snapshot:              { label: "Project production snapshot",   feature: "erp_insights" },
  // In no default layout: a platform admin adds it to the demo workspace first (rule 10).
  my_briefing:              { label: "My day (daily briefing)",       feature: "ai_assistant" },
};

export function isAnalyticsId(id: string): id is AnalyticsMetricId {
  return id in ANALYTICS_META;
}

/**
 * Modules a block needs IN ADDITION to its own `feature`: a tender workspace that did not buy Contract projects must not get the buy-out
 * blocks, and one without Pipeline has no tenders to show. Every tender block reads tenders, which live in the Pipeline module.
 */
const TENDER_NEEDS: (keyof TenantFeatures)[] = ["pipeline"];
export const ANALYTICS_REQUIRES: Partial<Record<AnalyticsMetricId, (keyof TenantFeatures)[]>> = {
  tender_open_pipeline: TENDER_NEEDS, tender_weighted: TENDER_NEEDS, tender_closing_soon: TENDER_NEEDS, tender_win_rate: TENDER_NEEDS,
  tender_by_stage: TENDER_NEEDS, tender_closing_list: TENDER_NEEDS, tender_won_lost: TENDER_NEEDS, tender_by_client: TENDER_NEEDS,
  tender_attention: TENDER_NEEDS, tender_trend: TENDER_NEEDS, tender_deadlines: TENDER_NEEDS,
  tender_buyout_committed: [...TENDER_NEEDS, "contract_projects"], tender_buyout: [...TENDER_NEEDS, "contract_projects"],
  pf_margin_at_risk: ["contract_projects"], pf_forecast_margin: ["contract_projects"], pf_cost_to_complete: ["contract_projects"],
  pf_billing_behind: ["contract_projects"], pf_portfolio: ["contract_projects"], pf_cash: ["contract_projects"],
  ei_status: ["contract_projects"], ei_late: ["contract_projects"], ei_progress: ["contract_projects"],
  ei_by_project: ["contract_projects"], ei_due_weeks: ["contract_projects"], ei_snapshot: ["contract_projects"],
};

/** Whether the workspace owns every module this analytics block depends on: its own flag and the ones it also needs. */
export function analyticsFeatureOn(id: AnalyticsMetricId, features: Partial<TenantFeatures> | null | undefined): boolean {
  const f = features ?? {};
  const own = ANALYTICS_META[id].feature;
  if (own && f[own] !== true) return false;
  return (ANALYTICS_REQUIRES[id] ?? []).every((k) => f[k] === true);
}
