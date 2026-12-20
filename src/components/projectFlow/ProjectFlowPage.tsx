import ObjectRecordPage from "@/components/page/ObjectRecordPage";
import RecordActivity from "@/components/page/RecordActivity";
import RelatedFlowList from "@/components/docflow/RelatedFlowList";
import ProjectMenu from "@/components/contractProjects/ProjectMenu";
import { ProjectCosting } from "@/components/contractProjects/ProjectWorkTabs";
import Button from "@/components/ui/Button";
import StatusPill from "@/components/ui/StatusPill";
import { loadD365 } from "@/lib/connectors/d365/server";
import { ROUTES } from "@/lib/constants";
import { FLOW_STAGES, flowStage } from "@/lib/contractProjects/flow";
import { loadFlowCosting } from "@/lib/contractProjects/flowCostServer";
import { loadFlowDrawings, loadFlowLines, requirementSent } from "@/lib/contractProjects/flowServer";
import { day } from "@/lib/contractProjects/format";
import type { ProjectCtx } from "@/lib/contractProjects/server";
import type { ProjectView } from "@/lib/contractProjects/view";
import FlowBoq from "./FlowBoq";
import FlowD365Project from "./FlowD365Project";
import FlowDetails from "./FlowDetails";
import FlowDrawings from "./FlowDrawings";
import FlowProduction from "./FlowProduction";
import ProjectProductionPlan from "@/components/productionPlan/ProjectProductionPlan";
import FlowRequirements from "./FlowRequirements";

type Costing = { view: boolean; create: boolean } | null;

/**
 * The project after the award for a workspace on the drawings flow (config.contract_project_flow): what was sold, the drawings that make it, what
 * production has to make. No budget: the quoted cost and margin are read from the quote, for people who may see them. Estimates and RFQs made on the project earlier stay reachable under Related; new ones are made on
 * the deal. Access was decided by the page that renders this.
 */
export default async function ProjectFlowPage({ req, view, back, tab, deletable, rich, members, can, estimates, rfqs, quoteHref, accountHref }: {
  req: ProjectCtx; view: ProjectView; back: { href: string; label: string }; tab: string | undefined; deletable: boolean; rich: boolean;
  members: { user_id: string; name: string | null; email: string | null }[];
  can: { drawings: boolean; draw: boolean; requirements: boolean; create: boolean; visual: boolean; plan?: boolean };
  estimates: Costing; rfqs: Costing; quoteHref: string | null; accountHref: string | undefined;
}) {
  const { admin, tenantId } = req;
  const p = view.project;
  const closed = p.status === "closed";
  const qo = view.quoteOrigin;
  const count = async (table: "estimates" | "rfqs", on: boolean) => {
    if (!on) return 0;
    const q = admin.from(table).select("id", { count: "exact", head: true }).eq("tenant_id", tenantId);
    return (await (table === "estimates" ? q.eq("project_id", p.id) : q.eq("origin_type", "contract_project").eq("origin_id", p.id))).count ?? 0;
  };
  const quote = qo ? { type: qo.type, id: qo.id } : null;
  const [lines, drawings, req1, d365, estCount, rfqCount, costing] = await Promise.all([
    loadFlowLines(admin, tenantId, quote),
    can.drawings ? loadFlowDrawings(admin, tenantId, { projectId: p.id }, req.userId) : Promise.resolve([]),
    requirementSent(admin, tenantId, p.id),
    loadD365(admin, tenantId),
    count("estimates", !!estimates?.view), count("rfqs", !!rfqs?.view),
    // Cost and margin: the person must be able to open the quote AND the costing behind it (estimates or RFQs).
    quoteHref && (estimates?.view || rfqs?.view) ? loadFlowCosting(admin, tenantId, quote, { currency: p.currency, estimates: !!estimates?.view, rfqs: !!rfqs?.view }) : Promise.resolve(null),
  ]);
  const stage = flowStage({ closed, requirementSent: req1.sent });
  const linked = p.erp_id || null;
  const canLink = !!d365 && view.canEdit && !closed && (req.role === "admin" || p.manager_id === req.userId);
  const canDraw = can.draw && !closed;
  const newHref = `${ROUTES.drawingNew}?project=${p.id}`;
  const canCreate = canLink && can.create && d365?.cfg.product === "fo";
  const sendFirst = canCreate && !linked && drawings.length > 0;
  const d365Field = <FlowD365Project projectId={p.id} linked={linked} canLink={canLink} canCreate={canCreate} />;

  return (
    <ObjectRecordPage
      backHref={back.href}
      backLabel={back.label}
      title={p.name}
      reference={p.ref}
      status={<StatusPill label={FLOW_STAGES[stage.current]} tone={closed ? "green" : stage.current === 1 ? "amber" : "blue"} />}
      menu={<ProjectMenu projectId={p.id} status={p.status} canEdit={view.canEdit} deletable={deletable} flow />}
      primaryAction={sendFirst ? <FlowD365Project projectId={p.id} linked={linked} canLink={canLink} canCreate={canCreate} as="primary" />
        : canDraw ? <Button variant="primary" href={newHref} data-guide="project.drawing.new">New drawing</Button> : undefined}
      facts={rich ? undefined : [{ label: "Account", value: view.account_name ?? "—" }, { label: "D365 project", value: d365Field }, { label: "Start", value: day(p.planned_start) }]}
      rich={rich ? {
        fields: [{ label: "Account", value: view.account_name ?? "—", href: accountHref }, { label: "D365 project", value: d365Field }, { label: "Start", value: day(p.planned_start) }],
        stages: stage,
      } : undefined}
      basePath={ROUTES.contractProject(p.id)}
      activeTab={tab === "items" ? "requirements" : tab}
      tabs={[
        { id: "boq", label: "BOQ", count: lines.length || undefined, content: <FlowBoq projectId={p.id} lines={lines} drawings={drawings} quote={qo ? { href: quoteHref, ref: qo.ref ?? null } : null} canDraw={canDraw} costing={costing} /> },
        ...(can.drawings ? [{ id: "drawings", label: "Drawings", count: drawings.length || undefined, content: <FlowDrawings drawings={drawings} lines={lines} newHref={canDraw && sendFirst ? newHref : undefined} canChange={canDraw} empty={canDraw ? "Add the first drawing of this project." : "This project has no drawings."} /> }] : []),
        ...(can.requirements ? [{ id: "requirements", label: "Item requirements", count: req1.lines || undefined, content: <FlowRequirements projectId={p.id} canLink={canLink} canCreate={canCreate} closed={closed} /> }] : []),
        ...(d365 ? [{ id: "production", label: "Production", content: <FlowProduction projectId={p.id} linked={!!linked} visual={can.visual} /> }] : []),
        ...(can.plan ? [{ id: "production-plan", label: "Production plan", content: <ProjectProductionPlan admin={admin} tenantId={tenantId} userId={req.userId} projectId={p.id} /> }] : []),
        {
          id: "related", label: "Related",
          content: (
            <div style={{ display: "grid", gap: 14 }}>
              <RelatedFlowList kind="contract_project" id={p.id} />
              {estCount + rfqCount > 0 && <ProjectCosting admin={admin} tenantId={tenantId} projectId={p.id} projectRef={p.ref ?? p.name} estimates={estCount > 0 && estimates ? { ...estimates, create: false } : null} rfqs={rfqCount > 0 && rfqs ? { ...rfqs, create: false } : null} />}
            </div>
          ),
        },
        {
          id: "overview", label: "Details",
          content: <FlowDetails projectId={p.id} members={members} canEdit={view.canEdit && !closed} linked={linked} canLink={canLink} canCreate={canCreate}
            initial={{ name: p.name, manager_id: p.manager_id ?? "", planned_start: p.planned_start ?? "", planned_end: p.planned_end ?? "" }} />,
        },
        { id: "activity", label: "Activity", content: <RecordActivity objectType="contract_projects" objectId={p.id} isAdmin={req.role === "admin"} /> },
      ]}
    />
  );
}
