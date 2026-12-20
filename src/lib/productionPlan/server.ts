import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminSupabase, requireTenantUser } from "@/lib/supabase-server";
import { getTenant, tenantHasFeature } from "@/lib/tenant";
import { getExtension } from "@/extensions/registry";
import { canEditWorkcenter, canViewWorkcenter, resolvePermissions } from "@/lib/permissions";
import { isMissingSchema } from "@/lib/tender/server";
import { readAllPages } from "@/lib/pagedRead";
import { chunk } from "@/lib/erpInsights/pure";
import { loadApprovals } from "@/lib/recordApprovals/server";
import { loadReleasedElements, type ReleasedElement } from "@/lib/drawings/released";
import { orderWriterFor } from "./erpOrders";
import { addDays, elementLock, FALLBACK_HOURS, hoursOfRoute, steelOfAttrs, weekStartOf } from "./rules";
import { DEFAULT_WORKING_DAYS, PLAN_STATUSES, type PlanBoard, type PlanEntry, type PlanItem, type PlanMould, type PlanProject, type PlanStatus } from "./types";

// Shared plumbing of the /api/production-plan* routes and the pages (migration 0283). Every query is tenant-scoped on the admin client
// (MULTI_TENANT_GUARDRAILS.md); every one tolerates the migration being pending; nothing runs for a workspace without the platform-admin
// flag `production_plan` (the gate answers 404 first). The tables carry a select-only member policy, so every write is made here, after the gate.

export const PLAN_MIGRATION = "supabase/migrations/0283_production_plan.sql";
export { isMissingSchema };
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type PlanCtx = { admin: SupabaseClient; supabase: SupabaseClient; tenantId: string; userId: string; role: "admin" | "member"; canEdit: boolean };
export type Failure = { status: number; error: string; extra?: Record<string, unknown> };
export const needsUpdate = (): Failure => ({
  status: 503, error: "A database update is needed before the production plan can be used. Ask your administrator to apply it.",
  extra: { needsDatabaseUpdate: true, migration: PLAN_MIGRATION },
});

/** The gate every route starts with: a signed-in member of a workspace that owns the module and may open it. `write` also needs the edit grant. */
export async function openPlanRequest(opts: { write?: boolean; admin?: boolean } = {}): Promise<{ ok: true; req: PlanCtx } | ({ ok: false } & Failure)> {
  let ctx;
  try {
    ctx = await requireTenantUser();
  } catch (e: unknown) {
    const err = e as { status?: number; message?: string };
    return { ok: false, status: err.status ?? 401, error: err.message ?? "Unauthorized" };
  }
  const { supabase, tenantId, userId, role } = ctx;
  const notFound = { ok: false as const, status: 404, error: "Not found" };
  if (!(await tenantHasFeature(supabase, tenantId, "production_plan"))) return notFound;
  const perms = await resolvePermissions(supabase, tenantId, userId, role);
  if (!canViewWorkcenter(perms, "production_plan")) return notFound;
  const canEdit = canEditWorkcenter(perms, "production_plan");
  if (opts.admin && role !== "admin") return { ok: false, status: 403, error: "Only a workspace admin can do this" };
  if (opts.write && !canEdit) return { ok: false, status: 403, error: "You can view the production plan but not change it" };
  return { ok: true, req: { admin: createAdminSupabase(), supabase, tenantId, userId, role, canEdit } };
}

// ── Moulds ───────────────────────────────────────────────────────────────────────────────────────────────────────────

export const MOULD_COLS = "id, name, kind, accepts, capacity_hours, erp_id, sort_order, active";

export const normaliseMould = (r: Record<string, unknown>): PlanMould => ({
  id: String(r.id), name: String(r.name), kind: String(r.kind ?? ""), accepts: Array.isArray(r.accepts) ? (r.accepts as unknown[]).map(String) : [],
  capacity_hours: Number(r.capacity_hours ?? 8), erp_id: (r.erp_id as string | null) ?? null, sort_order: Number(r.sort_order ?? 0), active: r.active !== false,
});

export async function loadMoulds(admin: SupabaseClient, tenantId: string): Promise<{ pending: boolean; moulds: PlanMould[] }> {
  const { data, error } = await admin.from("production_moulds").select(MOULD_COLS).eq("tenant_id", tenantId).order("sort_order").order("name").limit(500);
  if (error) return { pending: isMissingSchema(error), moulds: [] };
  return { pending: false, moulds: ((data ?? []) as Record<string, unknown>[]).map(normaliseMould) };
}

/** One mould of this workspace, or null. A foreign id from a request body never reaches a write without this. */
export async function loadMould(admin: SupabaseClient, tenantId: string, id: unknown): Promise<PlanMould | null> {
  if (typeof id !== "string" || !UUID_RE.test(id)) return null;
  const { data } = await admin.from("production_moulds").select(MOULD_COLS).eq("id", id).eq("tenant_id", tenantId).maybeSingle();
  return data ? normaliseMould(data as Record<string, unknown>) : null;
}

// ── Entries ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export const ENTRY_COLS = "id, project_id, element_item_id, piece_no, mould_id, plan_date, hours, volume_m3, steel_t, status, erp_state, erp_order_ref, erp_error";

type EntryRow = Record<string, unknown>;

async function withLabels(admin: SupabaseClient, tenantId: string, rows: EntryRow[]): Promise<PlanEntry[]> {
  const itemIds = [...new Set(rows.map((r) => String(r.element_item_id)))];
  const items = new Map<string, { sku: string; drawing_id: string | null }>();
  for (const part of chunk(itemIds, 100)) {
    const { data } = await admin.from("element_items").select("id, sku, drawing_id").eq("tenant_id", tenantId).in("id", part);
    for (const i of (data ?? []) as { id: string; sku: string; drawing_id: string | null }[]) items.set(i.id, { sku: i.sku, drawing_id: i.drawing_id });
  }
  const drawingIds = [...new Set([...items.values()].map((i) => i.drawing_id).filter((x): x is string => !!x))];
  const numbers = new Map<string, string>();
  for (const part of chunk(drawingIds, 100)) {
    const { data } = await admin.from("drawings").select("id, drawing_no").eq("tenant_id", tenantId).in("id", part);
    for (const d of (data ?? []) as { id: string; drawing_no: string }[]) numbers.set(d.id, d.drawing_no);
  }
  const num = (v: unknown) => (v == null ? null : Number(v));
  return rows.map((r) => {
    const it = items.get(String(r.element_item_id));
    return {
      id: String(r.id), project_id: String(r.project_id), element_item_id: String(r.element_item_id), piece_no: Number(r.piece_no), mould_id: String(r.mould_id),
      plan_date: String(r.plan_date).slice(0, 10), hours: Number(r.hours ?? 0), volume_m3: num(r.volume_m3), steel_t: num(r.steel_t),
      status: (PLAN_STATUSES as readonly string[]).includes(String(r.status)) ? (r.status as PlanStatus) : "planned",
      erp_state: (r.erp_state as PlanEntry["erp_state"]) ?? null, erp_order_ref: (r.erp_order_ref as string | null) ?? null, erp_error: (r.erp_error as string | null) ?? null,
      sku: it?.sku ?? "—", drawing_no: it?.drawing_id ? numbers.get(it.drawing_id) ?? null : null,
    };
  });
}

export async function loadEntries(admin: SupabaseClient, tenantId: string, f: { from?: string; to?: string; projectId?: string; ids?: readonly string[]; mouldId?: string }): Promise<{ pending: boolean; entries: PlanEntry[] }> {
  const { data, error } = await readAllPages<EntryRow>((lo, hi) => {
    let q = admin.from("production_plan_entries").select(ENTRY_COLS).eq("tenant_id", tenantId);
    if (f.from) q = q.gte("plan_date", f.from);
    if (f.to) q = q.lte("plan_date", f.to);
    if (f.projectId) q = q.eq("project_id", f.projectId);
    if (f.mouldId) q = q.eq("mould_id", f.mouldId);
    if (f.ids) q = q.in("id", [...f.ids]);
    return q.order("plan_date").order("id").range(lo, hi);
  });
  if (error) return { pending: isMissingSchema(error), entries: [] };
  return { pending: false, entries: await withLabels(admin, tenantId, data ?? []) };
}

// ── Items: what can be planned, and why not ──────────────────────────────────────────────────────────────────────────

type ItemRow = { id: string; sku: string; project_id: string; drawing_id: string | null; revision_id: string | null; type_code: string | null; pieces: number | string; route: unknown };

function figuresOf(rows: readonly ReleasedElement[], drawingId: string | null, sku: string): { volume: number | null; steel: number | null } {
  const hit = rows.filter((r) => r.drawing_id === drawingId && r.element_code === sku);
  const qty = hit.reduce((s, r) => s + r.qty, 0);
  if (!hit.length || qty <= 0) return { volume: null, steel: null };
  const vol = hit.filter((r) => r.volume_m3 !== null);
  const stl = hit.map((r) => ({ q: r.qty, s: steelOfAttrs(r.attrs) })).filter((x) => x.s !== null);
  return {
    volume: vol.length ? Math.round((vol.reduce((s, r) => s + (r.volume_m3 ?? 0) * r.qty, 0) / qty) * 1000) / 1000 : null,
    steel: stl.length ? Math.round((stl.reduce((s, x) => s + (x.s ?? 0) * x.q, 0) / qty) * 10_000) / 10_000 : null,
  };
}

/** The finished items of the workspace's projects with the pieces still to plan and the lock of their drawing. `itemIds` and `projectId` narrow it. */
export async function loadPlanItems(admin: SupabaseClient, tenantId: string, userId: string, f: { projectId?: string; itemIds?: readonly string[] } = {}): Promise<PlanItem[]> {
  const { data, error } = await readAllPages<ItemRow>((lo, hi) => {
    let q = admin.from("element_items").select("id, sku, project_id, drawing_id, revision_id, type_code, pieces, route").eq("tenant_id", tenantId).not("project_id", "is", null);
    if (f.projectId) q = q.eq("project_id", f.projectId);
    if (f.itemIds) q = q.in("id", [...f.itemIds]);
    return q.order("sku").order("id").range(lo, hi);
  });
  if (error || !data?.length) return [];
  const rows = data;

  const taken = new Map<string, number>();
  const counts = await readAllPages<{ element_item_id: string }>((lo, hi) => {
    let q = admin.from("production_plan_entries").select("element_item_id").eq("tenant_id", tenantId);
    if (f.projectId) q = q.eq("project_id", f.projectId);
    if (f.itemIds) q = q.in("element_item_id", [...f.itemIds]);
    return q.order("id").range(lo, hi);
  });
  for (const e of counts.data ?? []) taken.set(e.element_item_id, (taken.get(e.element_item_id) ?? 0) + 1);

  const drawingIds = [...new Set(rows.map((r) => r.drawing_id).filter((x): x is string => !!x))];
  const revisionIds = [...new Set(rows.map((r) => r.revision_id).filter((x): x is string => !!x))];
  const projectIds = [...new Set(rows.map((r) => r.project_id))];
  const drawings = new Map<string, string>(), revisions = new Map<string, { status: string; label: string }>(), projects = new Map<string, string>();
  for (const part of chunk(drawingIds, 100)) {
    const { data: d } = await admin.from("drawings").select("id, drawing_no").eq("tenant_id", tenantId).in("id", part);
    for (const x of (d ?? []) as { id: string; drawing_no: string }[]) drawings.set(x.id, x.drawing_no);
  }
  for (const part of chunk(revisionIds, 100)) {
    const { data: d } = await admin.from("drawing_revisions").select("id, status, rev_label").eq("tenant_id", tenantId).in("id", part);
    for (const x of (d ?? []) as { id: string; status: string; rev_label: string }[]) revisions.set(x.id, { status: x.status, label: x.rev_label });
  }
  for (const part of chunk(projectIds, 100)) {
    const { data: d } = await admin.from("contract_projects").select("id, name").eq("tenant_id", tenantId).in("id", part);
    for (const x of (d ?? []) as { id: string; name: string }[]) projects.set(x.id, x.name);
  }
  const approvalKeys = new Map<string, string | null>();
  for (const r of rows) if (r.drawing_id) approvalKeys.set(r.drawing_id, r.revision_id);
  const { views } = await loadApprovals(admin, tenantId, "drawings", approvalKeys, userId);
  const released = await loadReleasedElements(admin, { tenantId, projectId: projectIds.length === 1 ? projectIds[0] : null });

  return rows.filter((r) => projects.has(r.project_id)).map((r) => {
    const pieces = Math.max(0, Math.floor(Number(r.pieces) || 0));
    const planned = taken.get(r.id) ?? 0;
    const rev = r.revision_id ? revisions.get(r.revision_id) : undefined;
    const view = r.drawing_id ? views.get(r.drawing_id) : undefined;
    const approval = view && !view.stale && (view.status === "pending" || view.status === "rejected" || view.status === "approved") ? view.status : null;
    const lock = elementLock({ revisionStatus: rev?.status ?? null, approval });
    const route = hoursOfRoute(r.route);
    const fig = figuresOf(released.rows, r.drawing_id, r.sku);
    return {
      id: r.id, sku: r.sku, project_id: r.project_id, project_name: projects.get(r.project_id) ?? "", drawing_id: r.drawing_id,
      drawing_no: r.drawing_id ? drawings.get(r.drawing_id) ?? null : null, rev_label: rev?.label ?? null, type_code: r.type_code,
      pieces, planned, remaining: Math.max(0, pieces - planned), hours: route ?? FALLBACK_HOURS, hours_known: route !== null,
      volume_m3: fig.volume, steel_t: fig.steel, lock: lock?.lock ?? null, lock_why: lock?.why ?? null,
    };
  });
}

// ── The board and the project tab ────────────────────────────────────────────────────────────────────────────────────

export async function loadBoard(ctx: PlanCtx, opts: { week?: string | null; workingDays?: readonly number[]; projectId?: string | null } = {}): Promise<PlanBoard> {
  const weekStart = weekStartOf(opts.week ?? new Date().toISOString().slice(0, 10));
  const empty: PlanBoard = { pending: false, moulds: [], entries: [], items: [], projects: [], weekStart, workingDays: [...(opts.workingDays ?? DEFAULT_WORKING_DAYS)], canEdit: ctx.canEdit, ordersWired: (await orderWriterFor(ctx.admin, ctx.tenantId)).wired };
  const [{ pending, moulds }, ent] = await Promise.all([
    loadMoulds(ctx.admin, ctx.tenantId),
    loadEntries(ctx.admin, ctx.tenantId, { from: weekStart, to: addDays(weekStart, 6), projectId: opts.projectId ?? undefined }),
  ]);
  if (pending || ent.pending) return { ...empty, pending: true };
  const all = await loadPlanItems(ctx.admin, ctx.tenantId, ctx.userId, { projectId: opts.projectId ?? undefined });
  const items = all.filter((i) => i.remaining > 0);
  const ids = new Set([...items.map((i) => i.project_id), ...ent.entries.map((e) => e.project_id)]);
  const projects: PlanProject[] = [];
  for (const part of chunk([...ids], 100)) {
    const { data } = await ctx.admin.from("contract_projects").select("id, name, ref").eq("tenant_id", ctx.tenantId).in("id", part);
    projects.push(...((data ?? []) as PlanProject[]));
  }
  projects.sort((a, b) => a.name.localeCompare(b.name));
  return { ...empty, moulds, entries: ent.entries, items, projects };
}

/** The numbers of the project tab: every piece of one project and the weeks it is planned in. */
export async function loadProjectPlan(admin: SupabaseClient, tenantId: string, userId: string, projectId: string): Promise<{ pending: boolean; entries: PlanEntry[]; items: PlanItem[] }> {
  const ent = await loadEntries(admin, tenantId, { projectId });
  if (ent.pending) return { pending: true, entries: [], items: [] };
  return { pending: false, entries: ent.entries, items: await loadPlanItems(admin, tenantId, userId, { projectId }) };
}

/** The working days a person sees first: the workspace's extension default, else Monday to Friday. */
export async function defaultWorkingDays(): Promise<number[]> {
  const t = await getTenant();
  const days = (await getExtension(t?.slug ?? null)).productionPlanDefaults?.()?.workingDays;
  return days?.length ? [...days] : [...DEFAULT_WORKING_DAYS];
}
