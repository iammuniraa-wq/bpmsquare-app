import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { TenantFeatures } from "@/lib/constants";
import { createAdminSupabase, getAuthUser } from "@/lib/supabase-server";
import { getUserRole } from "@/lib/tenant";
import { canViewWorkcenter, resolvePermissions } from "@/lib/permissions";
import { erpInsightsForAnalytics } from "@/lib/erpInsights/dashboard";
import { loadDrawingList } from "@/lib/drawings/list";
import { getInboxAnalytics } from "@/lib/inbox/analytics";
import { tenderEnabled } from "@/lib/tender/server";
import { getTenderDeskData } from "@/lib/tenderDesk/server";
import { ageDays, pickProject, weekStartIso, type DtsBundle, type DtsData, type DtsEngineering, type DtsPreAward, type DtsProject, type DtsRequirements, type DtsView } from "./dts";

// The drawing-to-site home's data. Everything is read for this workspace only: the D365 figures from the read-back copy (never the ERP), the
// drawing, site-receipt, inbox and tender figures from this workspace's own rows. Each part has its own module and workcenter check and degrades
// to "not shown" rather than a crash; a pending migration reads as an empty part.

const schemaMissing = (e: { code?: string; message?: string } | null): boolean => !!e && (e.code === "42P01" || e.code === "42703" || /does not exist|schema cache/i.test(e.message ?? ""));

type ReqState = { project_id: string | null; linked: boolean; last_ok_at: string | null };

async function requirementsStates(admin: SupabaseClient, tenantId: string): Promise<ReqState[]> {
  const { data, error } = await admin.from("project_erp_state").select("project_id, linked, last_ok_at").eq("tenant_id", tenantId).eq("kind", "requirements").limit(5000);
  return error ? [] : ((data ?? []) as ReqState[]);
}

function requirementsState(all: readonly ReqState[], projectId: string | null): { read: number; linked: number } {
  const linked = all.filter((r) => r.linked && (!projectId || r.project_id === projectId));
  return { read: linked.filter((r) => r.last_ok_at).length, linked: linked.length };
}

type DrawingRows = Awaited<ReturnType<typeof loadDrawingList>>["rows"];

/** The drawing list once, plus when each waiting drawing was sent for review; every project's queue is worked out from these in memory. */
async function drawingSource(admin: SupabaseClient, tenantId: string): Promise<{ rows: DrawingRows; submitted: Map<string, string | null> } | null> {
  const list = await loadDrawingList(admin, tenantId);
  if (list.pending) return null;
  const rows = list.rows.filter((d) => !d.archived_at);
  const waitingIds = rows.filter((d) => d.waiting).map((d) => d.id).slice(0, 500);
  const submitted = new Map<string, string | null>();
  if (waitingIds.length) {
    const { data } = await admin.from("drawing_revisions").select("drawing_id, submitted_at").eq("tenant_id", tenantId).eq("status", "in_review").in("drawing_id", waitingIds).order("submitted_at", { ascending: true }).limit(2000);
    for (const r of (data ?? []) as { drawing_id: string; submitted_at: string | null }[]) if (!submitted.has(r.drawing_id)) submitted.set(r.drawing_id, r.submitted_at);
  }
  return { rows, submitted };
}

function engineering(src: { rows: DrawingRows; submitted: Map<string, string | null> }, projectId: string | null, now: Date): DtsEngineering {
  const rows = src.rows.filter((d) => !projectId || d.project_id === projectId);
  const since = weekStartIso(now);
  const waiting = rows.filter((d) => d.waiting);
  let oldest: number | null = null;
  let next: DtsEngineering["next"] = null;
  if (waiting.length) {
    const dated = waiting.map((d) => ({ d, at: src.submitted.get(d.id) ?? null })).sort((a, b) => String(a.at ?? "9").localeCompare(String(b.at ?? "9")));
    const first = dated[0];
    oldest = ageDays(first.at, now);
    next = { id: first.d.id, label: `${first.d.drawing_no}${first.d.title ? ` · ${first.d.title}` : ""}` };
  }
  const released = rows.filter((d) => d.released);
  return {
    addedThisWeek: rows.filter((d) => d.created_at >= since).length,
    inReview: waiting.length,
    oldestReviewDays: oldest,
    next,
    notSent: released.filter((d) => d.fo_status === "none").length,
    bomWaiting: rows.filter((d) => d.fo_status === "waiting").length,
    sent: rows.filter((d) => d.fo_status !== "none").length,
  };
}

async function preAward(admin: SupabaseClient, tenantId: string, features: Partial<TenantFeatures>, can: { inbox: boolean; pipeline: boolean }, now: Date): Promise<DtsPreAward> {
  const out: DtsPreAward = { enquiries: null, tenders: null, customerPos: null };
  if (features.inbox === true && can.inbox) out.enquiries = (await getInboxAnalytics(admin, tenantId, now)).unhandled;
  if (tenderEnabled(features) && features.pipeline !== false && can.pipeline) {
    try {
      const d = await getTenderDeskData(tenantId, { now, modules: { rfq: features.rfq === true, contract_projects: true } });
      if (!d.pending) out.tenders = { count: d.kpis.openCount, value: d.kpis.openValue, currency: d.currency };
    } catch (e) { console.error("[home] tender figures could not be read", e); }
  }
  if (can.pipeline) {
    const since = new Date(now.getTime() - 30 * 86_400_000).toISOString();
    const { data, error } = await admin.from("customer_pos").select("opportunity_id").eq("tenant_id", tenantId).gte("created_at", since).limit(200);
    if (!error) {
      const rows = (data ?? []) as { opportunity_id: string }[];
      out.customerPos = { count: rows.length, dealId: rows.length === 1 ? rows[0].opportunity_id : null };
    } else if (!schemaMissing(error)) console.error("[home] customer POs could not be read", error.message);
  }
  return out;
}

/** The home's figures for the signed-in person of `tenantId`: the all-projects view, every project's view (so the filter switches in the browser
 *  without a round trip) and the project the address asked for. `projectParam` is the raw ?project value; an id this workspace does not list is ignored. */
export async function loadDrawingToSite(args: { tenantId: string; features: Partial<TenantFeatures>; isDemo: boolean; projectParam: string | string[] | undefined; now?: Date }): Promise<DtsBundle | null> {
  const { tenantId, features } = args;
  const now = args.now ?? new Date();
  const user = await getAuthUser();
  const role = await getUserRole();
  if (!user || !role) return null;
  const admin = createAdminSupabase();
  const perms = await resolvePermissions(admin, tenantId, user.id, role);
  const canProjects = features.contract_projects === true && canViewWorkcenter(perms, "contract_projects");
  const canDrawings = features.drawing_register === true && canViewWorkcenter(perms, "drawing_register");
  const canSite = features.site_receipts === true && canViewWorkcenter(perms, "site_receipts");
  const canPipeline = features.pipeline === true && canViewWorkcenter(perms, "pipeline");
  const canInbox = features.inbox === true && canViewWorkcenter(perms, "inbox");
  const canProduction = features.production_visualize === true && canViewWorkcenter(perms, "production_visualize");

  // Parts that do not depend on the chosen project start now, alongside the D365 figures, instead of one after another.
  const preP = preAward(admin, tenantId, features, { inbox: canInbox, pipeline: canPipeline }, now);
  const activeP = canProjects ? admin.from("contract_projects").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId).neq("status", "closed") : null;
  const ei = canProjects ? await erpInsightsForAnalytics({ tenantId, features, isDemo: args.isDemo }) : null;
  // The same per-project counts the Late card uses (byProject), with the per-project detail only as a fallback.
  const counted = new Map((ei?.byProject ?? []).map((b) => [b.id, b]));
  const projects: DtsProject[] = (ei?.snapshot ?? []).map((p) => {
    const d = ei?.perProject?.[p.id];
    const c = counted.get(p.id);
    return {
      id: p.id, ref: p.ref ?? null, name: p.name ?? p.label, erpId: p.contract, customer: p.customer, orders: p.orders,
      open: c?.open ?? d?.open ?? 0, late: c?.late ?? d?.late ?? 0, endedShare: p.endedShare, requirements: p.requirements,
    };
  });
  const projectId = pickProject(args.projectParam, projects);

  // Everything per project is read once for the whole workspace, then cut per project in memory.
  const [drawSrc, reqStates, receipts, active, pre] = await Promise.all([
    canDrawings ? drawingSource(admin, tenantId) : Promise.resolve(null),
    ei ? requirementsStates(admin, tenantId) : Promise.resolve([] as ReqState[]),
    canSite
      ? admin.from("site_receipts").select("project_id").eq("tenant_id", tenantId).eq("status", "confirmed").gte("received_at", weekStartIso(now)).limit(5000)
      : Promise.resolve(null),
    activeP,
    preP,
  ]);
  const activeCount = typeof active?.count === "number" ? active.count : projects.length;
  const receiptRows = receipts && !receipts.error ? ((receipts.data ?? []) as { project_id: string | null }[]) : null;

  const viewFor = (pid: string | null): DtsView => {
    const project = pid ? projects.find((p) => p.id === pid) ?? null : null;
    const detail = pid ? ei?.perProject?.[pid] ?? null : null;
    let orders: DtsData["orders"] = null;
    let late: DtsData["late"] = null;
    let dueWeeks: DtsData["dueWeeks"] = null;
    let requirements: DtsRequirements | null = null;
    if (ei) {
      if (detail) {
        orders = { total: detail.orders, open: detail.open, late: detail.late, ended: detail.ended, statuses: detail.statuses };
        late = { count: detail.late, ofOpen: detail.open, oldest: detail.lateRows[0] ?? null, byProject: [], others: 0 };
        dueWeeks = ei.weeks.map((w, i) => ({ start: w.start, orders: detail.dueWeeks[i] ?? 0 }));
      } else {
        const ended = ei.statuses.filter((s) => s.finished).reduce((t, s) => t + s.count, 0);
        orders = { total: ei.totalOrders, open: ei.totalOrders - ended, late: ei.late.count, ended, statuses: ei.statuses };
        const top = ei.byProject.filter((p) => p.late > 0).sort((a, b) => b.late - a.late);
        const shown = top.slice(0, 2);
        late = {
          count: ei.late.count, ofOpen: ei.totalOrders - ended, oldest: ei.late.rows[0] ?? null,
          byProject: shown.map((p) => ({ id: p.id, label: p.label, late: p.late })),
          others: Math.max(0, ei.late.count - shown.reduce((t, p) => t + p.late, 0)),
        };
        dueWeeks = ei.weeks.map((w) => ({ start: w.start, orders: w.orders }));
      }
      const st = requirementsState(reqStates, pid);
      const lines = project ? project.requirements : projects.reduce((t, p) => t + p.requirements, 0);
      requirements = { lines, loading: st.linked === 0 || st.read < st.linked, readProjects: st.read, linkedProjects: st.linked };
    }
    return {
      project, orders, late, dueWeeks, requirements,
      engineering: drawSrc ? engineering(drawSrc, pid, now) : null,
      siteReceiptsThisWeek: receiptRows ? receiptRows.filter((r) => !pid || r.project_id === pid).length : null,
    };
  };

  const base: DtsData = {
    today: now.toISOString().slice(0, 10), projectCount: activeCount, projects, state: ei ? ei.state : "off", asOf: ei?.asOf ?? null, sample: ei?.sample ?? false, truncated: ei?.truncated ?? false,
    ...viewFor(null), preAward: pre,
    ask: features.ai_reports === true, canSite, canDrawings, canProjects, canPipeline, canInbox, canProduction, isAdmin: role === "admin",
  };
  const views: Record<string, DtsView> = {};
  for (const p of projects) views[p.id] = viewFor(p.id);
  return { base, views, initial: projectId };
}
