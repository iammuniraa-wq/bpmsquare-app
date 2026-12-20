import { notFound } from "next/navigation";
import { getTenant, requireFeature } from "@/lib/tenant";
import { canCreateWorkcenter, canEditWorkcenter, canViewWorkcenter, requireWorkcenterView, resolvePermissions } from "@/lib/permissions";
import { createAdminSupabase, requireTenantUser } from "@/lib/supabase-server";
import { ROUTES } from "@/lib/constants";
import StatusPill from "@/components/ui/StatusPill";
import ObjectRecordPage from "@/components/page/ObjectRecordPage";
import RecordActivity from "@/components/page/RecordActivity";
import ProjectOverview from "@/components/contractProjects/ProjectOverview";
import BudgetGrid from "@/components/contractProjects/BudgetGrid";
import WbsTab from "@/components/contractProjects/WbsTab";
import RevisionsPanel from "@/components/contractProjects/RevisionsPanel";
import HandoverPanel from "@/components/contractProjects/HandoverPanel";
import ProjectMenu from "@/components/contractProjects/ProjectMenu";
import { InvoicingSection, VariationsSection } from "@/components/contractProjects/AfterAwardSections";
import ProjectDetailsForm from "@/components/contractProjects/ProjectDetailsForm";
import { listMembersForPicker } from "@/lib/sales/opportunityServer";
import { loadProject, UUID_RE, type ProjectCtx } from "@/lib/contractProjects/server";
import { buildProjectView } from "@/lib/contractProjects/view";
import { estimateFillAvailable, estimateOfProject, fillAvailable } from "@/lib/contractProjects/allocationServer";
import { loadEmployeeChoices } from "@/lib/contractProjects/workPackagesServer";
import ProjectKpiStrip from "@/components/contractProjects/ProjectKpiStrip";
import ProjectPathBar from "@/components/contractProjects/ProjectPathBar";
import { projectTone } from "@/lib/contractProjects/format";
import { PROJECT_STATUS_LABEL, isTenderProject, projectSourceNote, sourceTypeOf } from "@/lib/contractProjects/types";
import BuyoutSection from "@/components/contractProjects/buyout/BuyoutSection";
import { buyoutVisible } from "@/components/contractProjects/buyout/rules";
import { wbsSummary } from "@/lib/contractProjects/wbsSummary";
import { ProjectSiteExpenses, ProjectSiteReceipts } from "@/components/site/ProjectSiteTabs";
import { canSeeProjectFinance } from "@/lib/projectFinance/access";
import { getProjectFinance, resolveFinanceAccess } from "@/lib/projectFinance/server";
import ForecastSection from "@/components/projectFinance/ForecastSection";
import HealthCard from "@/components/projectFinance/HealthCard";
import ElementItemsPanel from "@/components/contractProjects/ElementItemsPanel";
import ItemRequirementsPanel from "@/components/contractProjects/ItemRequirementsPanel";
import D365ProjectLink from "@/components/contractProjects/D365ProjectLink";
import { ProjectBoq, ProjectCosting, ProjectDrawings } from "@/components/contractProjects/ProjectWorkTabs";
import { getExtension } from "@/extensions/registry";
import { resolveConfig } from "@/lib/elementItems/config";
import DocumentFlowSlot from "@/components/docflow/DocumentFlowSlot";
import RelatedFlowList from "@/components/docflow/RelatedFlowList";
import ProjectProductionPlan from "@/components/productionPlan/ProjectProductionPlan";
import ProjectFlowPage from "@/components/projectFlow/ProjectFlowPage";
import { isDrawingsFlow } from "@/lib/contractProjects/flow";
import Button from "@/components/ui/Button";
import { isRichTenant } from "@/lib/nova/isNovaTenant";
import { richTabs } from "@/components/rich/richTabs";
import { day, money } from "@/lib/contractProjects/format";

/** The record page of a contract project: Overview (the visual summary), Budget, WBS, Buy-out (tender-made projects), Variations, Invoicing, Revisions, Handover, Activity. */
export default async function ContractProjectPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string; revision?: string }> }) {
  await requireWorkcenterView("contract_projects");
  await requireFeature("contract_projects");
  const { id } = await params;
  const { tab, revision } = await searchParams;
  const { supabase, tenantId, userId, role } = await requireTenantUser();
  const tenant = await getTenant();
  const perms = await resolvePermissions(supabase, tenantId, userId, role);
  const req: ProjectCtx = { admin: createAdminSupabase(), supabase, tenantId, userId, role, canEdit: canEditWorkcenter(perms, "contract_projects") };
  const found = await loadProject(req.admin, tenantId, id);
  if (found.kind === "pending") {
    return <div role="alert" style={{ fontSize: 13, color: "var(--amberink)" }}>Contract projects need a database update (migration 0226). Ask your administrator to apply it.</div>;
  }
  if (found.kind !== "ok") notFound();
  // The WBS and the employees who can own an item are read only where they are drawn: Overview (its counts), Budget and WBS.
  // In Rich the page can open on Budget, so no ?tab= needs what Budget needs.
  const rich = isRichTenant(tenant);
  const onBudgetTab = tab === "budget" || (rich && !tab);
  const onWbsTab = tab === "wbs";
  const withPackages = onBudgetTab || onWbsTab || !tab || tab === "overview";
  const view = await buildProjectView(req, found.project, { revisionId: revision && UUID_RE.test(revision) ? revision : null, withPackages });
  const employees = (onBudgetTab || onWbsTab) && view.canEdit ? await loadEmployeeChoices(req.admin, tenantId) : [];
  const p = view.project;
  const rev = view.revision;
  const revLabel = rev ? (rev.rev_no === 0 ? "Baseline" : `Revision ${rev.rev_no}`) : null;
  const members = view.canEdit && p.status !== "closed" ? await listMembersForPicker(req.admin, tenantId) : [];
  const buyoutOn = buyoutVisible(p, tenant?.features);
  const fromEstimate = estimateFillAvailable(p, !!(await estimateOfProject(req.admin, tenantId, p)));
  const deletable =p.status === "draft" && view.revisions.every((r) => r.status === "draft");
  // A project made from a tender goes back to that tender, and says which bid and which BOQ file it came from, in the header.
  const origin = view.origin;
  // Cost and margin (feature project_dashboards): the access is decided here, where the data is made. A caller who may not see it gets no tab,
  // no card and no figure in the page.
  const financeAccess = tenant?.features?.project_dashboards === true
    ? await resolveFinanceAccess({ supabase, tenantId, userId, role, features: tenant.features, config: tenant.config })
    : null;
  const financeVisible = !!financeAccess && canSeeProjectFinance(financeAccess.caller, p, userId);
  if (financeAccess?.caller.visibility === "granted" && !financeVisible) view.hideMargin = true;
  if (tenant?.config?.contract_project_hide_budget === true) { view.hideBudget = true; view.hideMargin = true; }
  if (tenant?.config?.contract_project_no_approval === true) { view.approval = null; view.needsApprovalUpdate = false; view.noApproval = true; }
  const health = financeAccess && financeVisible && (!tab || tab === "overview")
    ? await getProjectFinance({ admin: req.admin, tenantId, userId, access: financeAccess, features: tenant?.features, project: p })
    : null;
  // Items and BOM (released drawing elements -> items): the tab exists only for a workspace that owns the drawing register, may open it, and has
  // element rules (its own saved set, or its extension's starting set). Anyone else sees no tab.
  const itemsTab = tenant?.features?.drawing_register === true && canViewWorkcenter(perms, "drawing_register")
    && !!resolveConfig(tenant?.config?.element_items, (await getExtension(tenant?.slug ?? null)).elementItemDefaults?.() ?? null).config;
  // What the WBS holds, one line: "WBS 6 items · 14 lines · 2 unassigned" (a project made from a tender took it over).
  const wbsLine = view.packages.length > 0 ? `WBS ${wbsSummary(view)}` : null;
  const qo = view.quoteOrigin;
  const sourceType = sourceTypeOf(p);
  // A quote project goes back to the quote it was made from (when the caller may open it), a tender project to its tender, a project by hand to the list.
  const features = tenant?.features;
  const links = {
    quote: !!qo && (qo.type === "standard_quote" ? features?.standard_quotes === true && canViewWorkcenter(perms, "standard_quotes") : features?.quotations === true && canViewWorkcenter(perms, "quotations")),
    estimate: features?.estimator === true && canViewWorkcenter(perms, "estimates"),
    deal: features?.pipeline === true && canViewWorkcenter(perms, "pipeline"),
  };
  // Drawings, estimates and RFQs started from this project: each tab only for a workspace that owns the module and a person who may open it.
  const splitReq = tenant?.config?.contract_project_tabs?.includes("requirements") === true;
  const drawingsTab = features?.drawing_register === true && canViewWorkcenter(perms, "drawing_register");
  const estAccess = features?.estimator === true && canViewWorkcenter(perms, "estimates") ? { view: true, create: canCreateWorkcenter(perms, "estimates") && p.status !== "closed" } : null;
  const rfqAccess = features?.rfq === true && canViewWorkcenter(perms, "rfqs") ? { view: true, create: canEditWorkcenter(perms, "rfqs") && p.status !== "closed" } : null;
  const back = sourceType === "tender" && view.source ? { href: ROUTES.pipelineDetail(view.source.id), label: `Tender ${view.source.ref ?? view.source.title}` }
    : qo && links.quote ? { href: qo.type === "standard_quote" ? ROUTES.standardQuote(qo.id) : ROUTES.quotation(qo.id), label: `${qo.type === "standard_quote" ? "Standard quote" : "Quotation"} ${qo.ref ?? ""}`.trim() }
    : { href: ROUTES.contractProjects, label: "All contract projects" };
  const originMeta = [view.account_name, qo ? projectSourceNote(sourceType, qo.ref) : null, origin?.bid ? `from bid v${origin.bid.version_no}` : null, origin?.boq?.file_name, wbsLine].filter(Boolean).join(" · ");

  // The drawings flow (config.contract_project_flow): its own short record, with none of the budget tabs.
  if (isDrawingsFlow(tenant?.config)) {
    return (
      <ProjectFlowPage
        req={req} view={view} back={back} tab={tab} deletable={deletable} rich={rich} members={members} estimates={estAccess} rfqs={rfqAccess}
        can={{ drawings: drawingsTab, draw: drawingsTab && canEditWorkcenter(perms, "drawing_register"), requirements: itemsTab,
          create: !!(await getExtension(tenant?.slug ?? null)).erpProjectCreateDefaults?.(),
          visual: tenant?.features?.production_visualize === true && canViewWorkcenter(perms, "production_visualize"),
          plan: tenant?.features?.production_plan === true && canViewWorkcenter(perms, "production_plan") }}
        quoteHref={qo && links.quote ? (qo.type === "standard_quote" ? ROUTES.standardQuote(qo.id) : ROUTES.quotation(qo.id)) : null}
        accountHref={p.account_id && canViewWorkcenter(perms, "accounts") ? ROUTES.account(p.account_id) : undefined}
      />
    );
  }

  const allTabs = pickTabs(tenant?.config?.contract_project_tabs, tenant?.config?.contract_project_tab_labels, [
        ...(tenant?.config?.contract_project_tabs?.includes("boq") ? [{
          id: "boq", label: "BOQ",
          content: (
            <ProjectBoq admin={req.admin} tenantId={tenantId} quote={qo ? { type: qo.type, id: qo.id, ref: qo.ref ?? null } : null} currency={p.currency ?? "SAR"}>
              {estAccess || rfqAccess ? <ProjectCosting admin={req.admin} tenantId={tenantId} projectId={p.id} projectRef={p.ref ?? p.name} estimates={estAccess} rfqs={rfqAccess} /> : null}
            </ProjectBoq>
          ),
        }] : []),
        {
          id: "overview", label: "Overview",
          content: <>{rich ? <ProjectKpiStrip view={view} buyoutOn={buyoutOn} /> : null}<ProjectOverview view={view} buyoutOn={buyoutOn} originLinks={links} health={health ? <HealthCard finance={health.finance} isAdmin={role === "admin"} floor={financeAccess?.settings.marginFloor ?? null} forecastTab /> : undefined} editor={view.canEdit && p.status !== "closed" ? <><ProjectDetailsForm projectId={p.id} initial={{ name: p.name, contract_value: p.contract_value, planned_start: p.planned_start, planned_end: p.planned_end, manager_id: p.manager_id }} members={members} />{role === "admin" || p.manager_id === userId ? <D365ProjectLink projectId={p.id} /> : null}</> : undefined} /></>,
        },
        {
          id: "budget", label: "Budget", count: view.totals.lineCount,
          content: rev ? (
            <BudgetGrid
              key={rev.id} projectId={p.id} revision={rev} revisions={view.revisions} lines={view.lines} resources={view.resources}
              canEdit={view.canEdit} projectClosed={p.status === "closed"} currency={p.currency} buyoutOn={buyoutOn}
              contractValue={p.contract_value} valueNote={projectSourceNote(sourceType, qo?.ref)} marginFloor={view.marginFloor} basis={p.allocation_basis} allocation={view.allocation} packages={view.packages}
              packagesPending={view.packagesPending} employees={employees} fillAvailable={fillAvailable(p, view.lines)} estimateFillAvailable={fromEstimate} approval={view.approval}
            />
          ) : <div style={{ fontSize: 13, color: "var(--hint)" }}>There is no budget yet.</div>,
        },
        {
          id: "wbs", label: "WBS", count: view.packages.length || undefined,
          content: rev ? (
            <WbsTab
              projectId={p.id} basis={p.allocation_basis} revisionStatus={rev.status} projectClosed={p.status === "closed"} packages={view.packages} rows={view.allocation.wbsRows}
              unassigned={view.allocation.unassigned} lines={view.lines} employees={employees} currency={p.currency} canEdit={view.canEdit} pending={view.packagesPending}
              treePending={view.packagesTreePending} fromTender={isTenderProject(p)} buyoutOn={buyoutOn}
            />
          ) : <div style={{ fontSize: 13, color: "var(--hint)" }}>There is no budget yet, so there are no lines to group.</div>,
        },
        ...(drawingsTab ? [{ id: "drawings", label: "Drawings", content: <ProjectDrawings admin={req.admin} tenantId={tenantId} projectId={p.id} canCreate={!rich && canEditWorkcenter(perms, "drawing_register") && p.status !== "closed"} /> }] : []),
        ...(features?.production_plan === true && canViewWorkcenter(perms, "production_plan") ? [{ id: "production-plan", label: "Production plan", content: <ProjectProductionPlan admin={req.admin} tenantId={tenantId} userId={userId} projectId={p.id} /> }] : []),
        ...(estAccess || rfqAccess ? [{ id: "costing", label: "Estimates & RFQs", content: <ProjectCosting admin={req.admin} tenantId={tenantId} projectId={p.id} projectRef={p.ref ?? p.name} estimates={estAccess} rfqs={rfqAccess} /> }] : []),
        // A workspace that lists "requirements" gets Item requirements as its own tab; everyone else keeps both panels on Items and BOM.
        ...(itemsTab && splitReq ? [{ id: "requirements", label: "Item requirements", content: <ItemRequirementsPanel projectId={p.id} /> }] : []),
        ...(itemsTab ? [{ id: "items", label: "Items and BOM", content: splitReq ? <ElementItemsPanel projectId={p.id} /> : <div style={{ display: "grid", gap: 14 }}><ElementItemsPanel projectId={p.id} /><ItemRequirementsPanel projectId={p.id} /></div> }] : []),
        ...(buyoutOn ? [{ id: "buyout", label: "Buy-out", content: <BuyoutSection projectId={p.id} currency={p.currency} canEdit={view.canEdit && p.status !== "closed"} /> }] : []),
        // Site receipt and Site expenses (0258, 0259): behind their own platform-admin flags, so a workspace without them sees no tab.
        ...(features?.site_receipts === true ? [{ id: "site-receipts", label: "Receipts", content: <ProjectSiteReceipts projectId={p.id} /> }] : []),
        ...(features?.site_expenses === true ? [{ id: "site-expenses", label: "Expenses", content: <ProjectSiteExpenses projectId={p.id} /> }] : []),
        { id: "variations", label: "Client changes", content: <VariationsSection req={req} project={p} /> },
        { id: "invoicing", label: "Client billing", content: <InvoicingSection req={req} project={p} /> },
        ...(financeVisible ? [{ id: "forecast", label: "Forecast", content: <ForecastSection req={req} project={p} /> }] : []),
        { id: "revisions", label: "Revisions", count: view.revisions.length, content: <RevisionsPanel view={view} /> },
        { id: "handover", label: "ERP handover", content: <HandoverPanel projectId={p.id} revisionId={rev?.id ?? null} revLabel={revLabel} hasBudget={!!rev && view.lines.length > 0} buyoutOn={buyoutOn} /> },
        { id: "activity", label: "Activity", content: <RecordActivity objectType="contract_projects" objectId={p.id} isAdmin={role === "admin"} /> },
      ]);
  const richCanDraw = drawingsTab && canEditWorkcenter(perms, "drawing_register") && p.status !== "closed";
  const stepNow = view.path.steps.findIndex((x) => x.state === "current");
  const richFields = [
    { label: "Account", value: view.account_name ?? "—", href: p.account_id && canViewWorkcenter(perms, "accounts") ? ROUTES.account(p.account_id) : undefined },
    ...(view.hideBudget ? [] : [{ label: "Contract value", value: money(p.contract_value, p.currency ?? "SAR") }]),
    { label: "Start", value: day(p.planned_start) },
    { label: "End", value: day(p.planned_end) },
  ];

  return (
    <ObjectRecordPage
      backHref={back.href}
      backLabel={back.label}
      title={p.name}
      reference={p.ref}
      meta={originMeta || undefined}
      status={<StatusPill label={PROJECT_STATUS_LABEL[p.status]} tone={projectTone(p.status)} />}
      menu={<ProjectMenu projectId={p.id} status={p.status} canEdit={view.canEdit} deletable={deletable} />}
      externalLine={rich ? undefined : <><ProjectPathBar path={view.path} /><ProjectKpiStrip view={view} buyoutOn={buyoutOn} /><DocumentFlowSlot kind="contract_project" id={id} /></>}
      primaryAction={rich && richCanDraw ? <Button variant="primary" href={`${ROUTES.drawingNew}?project=${p.id}`} data-guide="project.drawing.new">New drawing</Button> : undefined}
      rich={rich ? { fields: richFields, stages: { labels: view.path.steps.map((x) => x.label), current: stepNow, allDone: view.path.current === "closed" } } : undefined}
      basePath={ROUTES.contractProject(p.id)}
      activeTab={tab}
      tabs={rich ? richTabs(allTabs, { order: RICH_TAB_ORDER, rename: { overview: "Details" }, related: <RelatedFlowList kind="contract_project" id={id} /> }) : allTabs}
    />
  );
}

const RICH_TAB_ORDER = ["drawings", "items", "requirements", "production-plan", "budget", "wbs", "costing", "boq", "buyout", "site-receipts", "site-expenses", "variations", "invoicing", "forecast", "revisions", "handover", "related", "overview", "activity"];

type TabDef = { id: string; label: string; content: React.ReactNode; count?: number };
// A workspace's own tab list (config.contract_project_tabs): only the listed tabs, in that order, with its own labels. No list = all tabs.
function pickTabs(order: string[] | undefined, labels: Record<string, string> | undefined, all: TabDef[]): TabDef[] {
  const named = (t: TabDef) => (labels?.[t.id]?.trim() ? { ...t, label: labels[t.id].trim() } : t);
  if (!order?.length) return all.filter((t) => t.id !== "boq").map(named);
  const byId = new Map(all.map((t) => [t.id, t]));
  return order.map((id) => byId.get(id)).filter((t): t is TabDef => !!t).map(named);
}
