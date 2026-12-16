import type { SupabaseClient } from "@supabase/supabase-js";
import ApprovalBanner from "@/components/approvals/ApprovalBanner";
import ApprovalMenu from "@/components/approvals/ApprovalMenu";
import CompareSection from "@/components/drawings/CompareSection";
import ExtractTab from "@/components/drawings/ExtractTab";
import FiledUnderCard from "@/components/drawings/FiledUnderCard";
import PushPanel from "@/components/drawings/PushPanel";
import RevisionsPanel from "@/components/drawings/RevisionsPanel";
import { pickRevision, type RevisionView } from "@/components/drawings/view";
import ExternalRecordSlot from "@/components/ExternalRecordSlot";
import ObjectSections from "@/components/fields/ObjectSections";
import ObjectRecordPage from "@/components/page/ObjectRecordPage";
import RecordActivity from "@/components/page/RecordActivity";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import StatusPill from "@/components/ui/StatusPill";
import { summaryOf } from "@/lib/cad/proposal";
import { ROUTES } from "@/lib/constants";
import { sizeText } from "@/lib/contractProjects/flow";
import { lineIdsOf, loadLinesOfProject } from "@/lib/contractProjects/flowServer";
import { FLOW_FO_LABEL, FLOW_FO_TONE, flowDrawingStage, foStatusOf } from "@/lib/drawings/flowStatus";
import type { FoStateRow } from "@/lib/drawings/foState";
import { loadProposal } from "@/lib/drawings/proposalStore";
import type { DrawingRow } from "@/lib/drawings/types";
import { approvalBlock, approvalChip } from "@/lib/recordApprovals/rules";
import { loadApprovals } from "@/lib/recordApprovals/server";
import BoqLineSelect from "./BoqLineSelect";
import { NewRevisionButton } from "./NewRevisionPanel";
import RefreshFoButton from "./RefreshFoButton";

type Filed = { id: string; ref: string | null; status?: string };

/** The drawing record on the project flow: read it, have it approved when somebody wants that, push it, make the next revision. */
export default async function DrawingFlowPage({ drawing, views, deal, project, canEdit, isAdmin, hasRules, hasOpen, rich, tab, admin, tenantId, userId, foRows, releasedLabel, related, usedBy }: {
  drawing: DrawingRow; views: RevisionView[]; deal: (Filed & { title: string }) | null; project: (Filed & { name: string }) | null;
  canEdit: boolean; isAdmin: boolean; hasRules: boolean; hasOpen: boolean; rich: boolean; tab: string | undefined;
  admin: SupabaseClient; tenantId: string; userId: string; foRows: FoStateRow[]; releasedLabel: string | null; related: React.ReactNode; usedBy: React.ReactNode;
}) {
  const id = drawing.id;
  const basePath = ROUTES.drawing(id);
  const rev = pickRevision(views) ?? null;
  const [stored, lines, lineIds, { views: approvals }] = await Promise.all([
    rev ? loadProposal(admin, tenantId, rev.id) : Promise.resolve({ kind: "none" as const }),
    project ? loadLinesOfProject(admin, tenantId, project.id) : Promise.resolve([]),
    lineIdsOf(admin, tenantId, [id]),
    loadApprovals(admin, tenantId, "drawings", new Map([[id, rev?.id ?? null]]), userId),
  ]);
  const proposal = stored.kind === "ok" ? stored.stored.proposal : null;
  const sum = proposal ? summaryOf(proposal) : null;
  const size = { pieces: sum?.required_qty ?? null, area_m2: sum?.area_m2 ?? null, volume_m3: sum?.volume_m3 ?? null, weight_t: sum?.weight_t ?? null };
  const fo = foStatusOf(rev ? foRows.find((r) => r.revision_id === rev.id) ?? null : null);
  const approval = approvals.get(id) ?? null;
  const block = approvalBlock(approval);
  const chip = approvalChip(approval);
  const line = lines.find((l) => l.id === lineIds.get(id)) ?? null;
  const closed = project?.status === "closed";
  const act = canEdit && !closed;
  const record = { type: "drawings" as const, id, name: `${drawing.drawing_no}${rev ? ` Rev. ${rev.rev_label}` : ""}` };

  // One next step: push it, read the answer, plan it for production, or change it once it is final.
  let primary: React.ReactNode;
  if (!act) primary = undefined;
  else if (!rev) primary = <NewRevisionButton drawingId={id} current={null} />;
  else if (fo === "final") primary = <NewRevisionButton drawingId={id} current={rev.rev_label} />;
  else if (fo === "approved" && project) primary = <Button variant="primary" href={`${ROUTES.contractProject(project.id)}?tab=requirements`} data-guide="drawings.requirement">Item requirement</Button>;
  else if (fo !== "none" && isAdmin && tab !== "push") primary = <RefreshFoButton drawingId={id} revisionId={rev.id} quiet={tab === "extract"} />;
  else if (fo === "none" && hasRules && tab !== "push") primary = block ? <Button variant="primary" disabled data-guide="drawings.push">Push to D365</Button> : <Button variant="primary" href={`${basePath}?tab=push`} data-guide="drawings.push">Push to D365</Button>;

  const fields = [
    project ? { label: "Project", value: project.ref ?? project.name, href: ROUTES.contractProject(project.id) } : { label: "Deal", value: deal ? deal.ref ?? deal.title : "—", href: deal ? ROUTES.pipelineDetail(deal.id) : undefined },
    ...(project ? [{ label: "BOQ line", value: line ? `${line.no}. ${line.text.length > 34 ? `${line.text.slice(0, 32)}…` : line.text}` : "None" }] : []),
    { label: "Pieces", value: size.pieces ? size.pieces.toLocaleString("en") : "—" },
    { label: "Per piece", value: sizeText(size) ?? "—" },
  ];

  return (
    <ObjectRecordPage
      backHref={project ? `${ROUTES.contractProject(project.id)}?tab=drawings` : deal ? `${ROUTES.pipelineDetail(deal.id)}?tab=drawings` : ROUTES.drawings}
      backLabel={project ? project.ref ?? project.name : deal ? deal.ref ?? deal.title : "All drawings"}
      title={rich ? `${drawing.drawing_no} ${drawing.title}` : drawing.drawing_no}
      tabTitle={`${drawing.drawing_no} ${drawing.title}`}
      reference={rev ? `Rev. ${rev.rev_label}` : drawing.ref}
      meta={drawing.title}
      status={<>{chip && <StatusPill label={chip.label} tone={chip.tone} />} {fo !== "none" && <StatusPill label={FLOW_FO_LABEL[fo]} tone={FLOW_FO_TONE[fo]} />}</>}
      menu={canEdit ? (
        <ApprovalMenu
          record={record} view={approval} ready={!!rev?.file_path && act} newRevision={act ? { current: rev?.rev_label ?? null } : null}
          extraItems={[{ label: "Download", href: rev ? `/api/drawings/${id}/revisions/${rev.id}/file` : undefined, hidden: !rev?.file_path, newTab: true }]}
          inlineEdit={{ overviewHref: `${basePath}?tab=details` }}
          adapt={{ objectType: "drawing", objectLabel: "Drawing", isAdmin }}
          remove={{ endpoint: `/api/drawings/${id}`, recordName: drawing.drawing_no, entityLabel: "drawing", afterHref: ROUTES.drawings, confirmBody: "Only a drawing that was never submitted can be deleted; otherwise archive it." }}
        />
      ) : undefined}
      rich={rich ? { fields, stages: flowDrawingStage({ checked: !!proposal?.accepted, fo }) } : undefined}
      primaryAction={primary}
      facts={rich ? undefined : fields.map(({ label, value }) => ({ label, value }))}
      externalLine={(
        <>
          {approval && <div style={{ marginTop: 10 }}><ApprovalBanner record={record} view={approval} canEdit={act} change={<NewRevisionButton drawingId={id} current={rev?.rev_label ?? null} label="Make a new revision" variant="secondary" size="sm" />} /></div>}
          <ExternalRecordSlot objectType="drawings" objectId={id} />
        </>
      )}
      basePath={basePath}
      activeTab={tab === "related" ? "details" : tab}
      tabs={[
        {
          id: "extract", label: "Lines",
          content: (
            <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 12 }}>
              {project && lines.length > 0 && act && <Card padding={14}><BoqLineSelect key={line?.id ?? ""} drawingId={id} lines={lines} value={line?.id ?? null} /></Card>}
              <ExtractTab drawingId={id} revisions={views} canEdit={act} hasRules={hasRules} hasOpen={hasOpen} pushHref={`${basePath}?tab=push`} flow fileFixed={!!approval} />
            </div>
          ),
        },
        ...(hasRules ? [{ id: "push", label: "Push to D365", content: <PushPanel drawingId={id} revisions={views} extractHref={basePath} extractLabel="Lines" blocked={block} /> }] : []),
        {
          id: "revisions", label: "Revisions", count: views.length,
          content: <div style={{ display: "grid", gap: 12 }}><RevisionsPanel drawingId={id} revisions={views} canEdit={act} hasOpen={hasOpen} flow fileFixed={!!approval} /><CompareSection drawingId={id} revisions={views} /></div>,
        },
        {
          id: "details", label: "Details",
          content: (
            <div style={{ display: "grid", gap: 12 }}>
              {related}
              <FiledUnderCard drawingId={id} opportunityId={drawing.opportunity_id} projectId={drawing.project_id} wbsItemId={drawing.wbs_item_id} canEdit={canEdit} flow />
              <ObjectSections objectType="drawing" record={{ ...drawing, released_rev: releasedLabel ?? "" } as unknown as Record<string, unknown>} patchUrl={`/api/drawings/${id}`} exclude={[]} />
              {usedBy}
            </div>
          ),
        },
        { id: "activity", label: "Activity", content: <RecordActivity objectType="drawings" objectId={id} isAdmin={isAdmin} /> },
      ]}
    />
  );
}
