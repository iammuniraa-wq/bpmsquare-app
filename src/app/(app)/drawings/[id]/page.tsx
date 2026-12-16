import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { requireTenantUser, createAdminSupabase } from "@/lib/supabase-server";
import { requireFeature, getTenant } from "@/lib/tenant";
import { isRichTenant } from "@/lib/nova/isNovaTenant";
import Button from "@/components/ui/Button";
import DrawingFlowPage from "@/components/projectFlow/DrawingFlowPage";
import { isDrawingsFlow } from "@/lib/contractProjects/flow";
import { RelatedRows } from "@/components/docflow/RelatedFlowList";
import { toneFor } from "@/lib/docflow/flow";
import { canEditWorkcenter, canViewWorkcenter, requireWorkcenterView, resolvePermissions } from "@/lib/permissions";
import { ROUTES } from "@/lib/constants";
import { c } from "@/lib/theme";
import StatusPill from "@/components/ui/StatusPill";
import ObjectRecordPage from "@/components/page/ObjectRecordPage";
import RecordMoreMenu from "@/components/page/RecordMoreMenu";
import RecordActivity from "@/components/page/RecordActivity";
import ExternalRecordSlot from "@/components/ExternalRecordSlot";
import ObjectSections from "@/components/fields/ObjectSections";
import RevisionsPanel from "@/components/drawings/RevisionsPanel";
import ExtractTab from "@/components/drawings/ExtractTab";
import PushPanel from "@/components/drawings/PushPanel";
import CompareSection from "@/components/drawings/CompareSection";
import UsedByPanel from "@/components/drawings/UsedByPanel";
import FiledUnderCard from "@/components/drawings/FiledUnderCard";
import { STATUS_TONE, fmtDate, type RevisionView } from "@/components/drawings/view";
import { loadDrawing, loadElementCounts, loadRevisions, loadType, namesFor } from "@/lib/drawings/server";
import { loadPinsOfDrawing } from "@/lib/drawings/boqPins";
import { headlineRevision, mayRelease, mayReturn } from "@/lib/drawings/rules";
import { STATUS_LABEL } from "@/lib/drawings/types";
import { loadCadMapping } from "@/lib/cad/proposalServer";
import { loadFoStates } from "@/lib/drawings/foStateServer";
import { bomChip, listStatus, LIST_STATUS_LABEL, LOCK_TEXT, routeChip } from "@/lib/drawings/foState";

// Links made before the tabs were simplified still land on the right one.
const LEGACY_TAB: Record<string, string> = { extraction: "extract", elements: "extract", compare: "revisions", usedby: "details" };

export default async function DrawingPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  await requireWorkcenterView("drawing_register");
  await requireFeature("drawing_register");
  const { supabase, tenantId, userId, role } = await requireTenantUser();
  const { id } = await params;
  const { tab } = await searchParams;
  const admin = createAdminSupabase();

  const found = await loadDrawing(admin, tenantId, id);
  if (found.kind === "pending") redirect(ROUTES.drawings);
  if (found.kind !== "ok") notFound();
  const drawing = found.drawing;
  const perms = await resolvePermissions(supabase, tenantId, userId, role);
  if (!canViewWorkcenter(perms, "drawing_register")) redirect(ROUTES.dashboard);
  const canEdit = canEditWorkcenter(perms, "drawing_register");

  const [{ rows: revisions }, type] = await Promise.all([loadRevisions(admin, tenantId, id), loadType(admin, tenantId, drawing.type_id)]);
  const [names, counts, { pins }] = await Promise.all([
    namesFor(admin, tenantId, revisions.flatMap((r) => [r.submitted_by, r.released_by])),
    loadElementCounts(admin, tenantId, revisions.map((r) => r.id)),
    loadPinsOfDrawing(admin, tenantId, id),
  ]);
  const nameOf = (u: string | null) => (u ? names.get(u) ?? null : null);

  const views: RevisionView[] = revisions.map((r) => ({
    ...r, submitted_by_name: nameOf(r.submitted_by), released_by_name: nameOf(r.released_by), elementCount: counts.get(r.id) ?? 0,
    canRelease: r.status === "in_review" && mayRelease({ type, submittedBy: r.submitted_by, userId, role }),
    canReturn: mayReturn({ type, revision: r, userId, role }),
    canEdit: canEdit && r.status === "draft",
  }));
  const at = headlineRevision(revisions, drawing.current_rev_id);
  const waiting = revisions.filter((r) => r.status === "in_review").length;
  const hasOpen = revisions.some((r) => r.status === "draft" || r.status === "in_review");
  const released = revisions.find((r) => r.id === drawing.current_rev_id);
  const basePath = ROUTES.drawing(id);
  // Reading rules for shop drawings (the workspace's extension): without them a PDF is only kept, and there is nothing to push to D365.
  const hasRules = !!(await loadCadMapping(admin, tenantId));
  // What D365 says about the BOM of the item sent from this drawing (the revision read last); empty before anything was sent or while 0273 is pending.
  const foRows = (await loadFoStates(admin, tenantId, { drawingIds: [id] })).rows.sort((a, b) => String(b.checked_at).localeCompare(String(a.checked_at)));
  const fo = foRows[0] ?? null;
  const foText = !fo || listStatus(fo) === "none" ? null : fo.locked_at ? LOCK_TEXT : (bomChip(fo)?.waiting ? bomChip(fo)?.text : routeChip(fo)?.waiting ? routeChip(fo)?.text : null) ?? LIST_STATUS_LABEL[listStatus(fo)];

  const [{ data: opp }, { data: prj }] = await Promise.all([
    drawing.opportunity_id ? admin.from("opportunities").select("id, ref, title, stage, outcome").eq("id", drawing.opportunity_id).eq("tenant_id", tenantId).maybeSingle() : Promise.resolve({ data: null }),
    drawing.project_id ? admin.from("contract_projects").select("id, ref, name, status").eq("id", drawing.project_id).eq("tenant_id", tenantId).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const o = opp as { id: string; ref: string | null; title: string; stage?: string; outcome?: string } | null;
  const p = prj as { id: string; ref: string | null; name: string; status?: string } | null;

  // The Rich record header: Lines first, one stage bar from what is already known (a revision, its read lines, the D365 state), the filed-under
  // records as the Related tab. A workspace not on Rich renders the page exactly as before.
  const tenant = await getTenant();
  const rich = isRichTenant(tenant);
  const headRev = at ?? null;
  const readLines = headRev ? counts.get(headRev.id) ?? 0 : 0;
  const foList = fo ? listStatus(fo) : "none";
  const stageNow = foList === "final" || fo?.locked_at ? 3 : foList !== "none" ? 2 : readLines > 0 ? 1 : 0;
  const cap = (x: string | undefined) => (x ? x.charAt(0).toUpperCase() + x.slice(1).replace(/_/g, " ") : null);
  const relatedRows = [
    ...(o ? [{ key: `o${o.id}`, kind: "Deal", ref: o.ref ?? o.title, sub: o.ref ? o.title : null, status: o.outcome && o.outcome !== "open" ? cap(o.outcome) : cap(o.stage), tone: toneFor(o.outcome && o.outcome !== "open" ? o.outcome : o.stage), href: `/pipeline/${o.id}` }] : []),
    ...(p ? [{ key: `p${p.id}`, kind: "Project", ref: p.ref ?? p.name, sub: p.ref ? p.name : null, status: cap(p.status), tone: toneFor(p.status), href: ROUTES.contractProject(p.id) }] : []),
    ...(fo?.item_number ? [{ key: "d365", kind: "D365 item", ref: fo.item_number, sub: null, status: foText ?? "Sent", tone: foList === "final" ? "done" as const : "open" as const, href: null }] : []),
  ];

  // The project flow (config.contract_project_flow): no release step, an optional approval, and the drawing's line of the project's BOQ.
  if (isDrawingsFlow(tenant?.config)) {
    return (
      <DrawingFlowPage
        drawing={drawing} views={views} deal={o} project={p} canEdit={canEdit} isAdmin={role === "admin"} hasRules={hasRules} hasOpen={hasOpen} rich={rich}
        tab={LEGACY_TAB[tab ?? ""] ?? tab} admin={admin} tenantId={tenantId} userId={userId} foRows={foRows} releasedLabel={released?.rev_label ?? null}
        related={<RelatedRows rows={relatedRows} />}
        usedBy={pins.length > 0 ? <UsedByPanel drawingId={id} opportunityId={drawing.opportunity_id} pins={pins} canEdit={canEdit} hasRelease={!!drawing.current_rev_id} /> : null}
      />
    );
  }

  return (
    <ObjectRecordPage
      backHref={ROUTES.drawings}
      backLabel="All drawings"
      title={drawing.drawing_no}
      tabTitle={`${drawing.drawing_no} ${drawing.title}`}
      reference={drawing.ref}
      meta={drawing.title}
      status={at ? <StatusPill label={`${at.rev_label} ${STATUS_LABEL[at.status]}`} tone={STATUS_TONE[at.status]} /> : undefined}
      menu={canEdit ? (
        <RecordMoreMenu
          inlineEdit={{ overviewHref: `${basePath}?tab=details` }}
          adapt={{ objectType: "drawing", objectLabel: "Drawing", isAdmin: role === "admin" }}
          remove={{ endpoint: `/api/drawings/${id}`, recordName: drawing.drawing_no, entityLabel: "drawing", afterHref: ROUTES.drawings, confirmBody: "Only a drawing that was never submitted can be deleted; otherwise archive it." }}
        />
      ) : undefined}
      rich={rich ? {
        stages: { labels: ["Uploaded", "Read", "Sent to D365", "Final in D365"], current: stageNow, allDone: stageNow === 3 },
        fields: [
          { label: "Filed under", value: o ? (o.ref ?? o.title) : p ? (p.ref ?? p.name) : "—", href: o ? `/pipeline/${o.id}` : p ? ROUTES.contractProject(p.id) : undefined },
          { label: "Type", value: type?.name ?? "—" },
          { label: "Lines", value: readLines > 0 ? String(readLines) : "None read" },
          { label: "Released", value: released ? `${released.rev_label}, ${fmtDate(released.released_at)}` : "Not yet" },
        ],
      } : undefined}
      primaryAction={rich && hasRules && canEdit && tab !== "push" ? <Button variant="primary" href={`${basePath}?tab=push`} data-guide="drawings.push">Push to D365</Button> : undefined}
      facts={[
        { label: "Type", value: type?.name ?? "—" },
        { label: "Released", value: released ? `${released.rev_label}, ${fmtDate(released.released_at)}` : "Not yet" },
        { label: "Filed under", value: o ? (o.ref ?? o.title) : p ? (p.ref ?? p.name) : "—" },
        { label: "Waiting", value: waiting > 0 ? `${waiting} for release` : "Nothing" },
        ...(foText ? [{ label: "D365", value: foText }] : []),
      ]}
      externalLine={<ExternalRecordSlot objectType="drawings" objectId={id} />}
      basePath={basePath}
      activeTab={LEGACY_TAB[tab ?? ""] ?? tab}
      tabs={[
        { id: "extract", label: rich ? "Lines" : "Extract", content: <ExtractTab drawingId={id} revisions={views} canEdit={canEdit} hasRules={hasRules} hasOpen={hasOpen} pushHref={`${basePath}?tab=push`} /> },
        ...(hasRules ? [{ id: "push", label: "Push to D365", content: <PushPanel drawingId={id} revisions={views} extractHref={basePath} /> }] : []),
        {
          id: "revisions", label: "Revisions", count: revisions.length,
          content: (
            <div style={{ display: "grid", gap: 12 }}>
              <RevisionsPanel drawingId={id} revisions={views} canEdit={canEdit} hasOpen={hasOpen} />
              <CompareSection drawingId={id} revisions={views} />
            </div>
          ),
        },
        {
          id: "details", label: "Details",
          content: (
            <div style={{ display: "grid", gap: 12 }}>
              <FiledUnderCard drawingId={id} opportunityId={drawing.opportunity_id} projectId={drawing.project_id} wbsItemId={drawing.wbs_item_id} canEdit={canEdit} />
              <ObjectSections objectType="drawing" record={{ ...drawing, released_rev: released?.rev_label ?? "" } as unknown as Record<string, unknown>} patchUrl={`/api/drawings/${id}`} exclude={[]} />
              <h2 className="bpm-t-section" style={{ margin: "8px 0 0" }}>Used by {pins.length > 0 ? `(${pins.length})` : ""}</h2>
              <UsedByPanel drawingId={id} opportunityId={drawing.opportunity_id} pins={pins} canEdit={canEdit} hasRelease={!!drawing.current_rev_id} />
            </div>
          ),
        },
        ...(rich ? [{ id: "related", label: "Related", content: <RelatedRows rows={relatedRows} /> }] : []),
        { id: "activity", label: "Activity", content: <RecordActivity objectType="drawings" objectId={id} isAdmin={role === "admin"} /> },
      ]}
      rail={(o || p) && !rich ? (
        <div style={{ fontSize: 13, color: c.muted, display: "grid", gap: 6 }}>
          {o && <div>Tender: <Link href={`/pipeline/${o.id}`}>{o.ref ?? o.title}</Link></div>}
          {p && <div>Project: <Link href={ROUTES.contractProject(p.id)}>{p.ref ?? p.name}</Link></div>}
        </div>
      ) : undefined}
    />
  );
}
