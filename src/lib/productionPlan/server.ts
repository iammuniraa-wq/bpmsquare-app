import "server-only";
import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminSupabase, requireTenantUser } from "@/lib/supabase-server";
import { tenantHasFeature } from "@/lib/tenant";
import { getExtension } from "@/extensions/registry";
import { canEditWorkcenter, canViewWorkcenter, resolvePermissions } from "@/lib/permissions";
import { isMissingSchema } from "@/lib/tender/server";
import { readAllPages } from "@/lib/pagedRead";
import { chunk } from "@/lib/erpInsights/pure";
import { aiConfigured } from "@/lib/ai/structured";
import { resolveConfig } from "@/lib/elementItems/config";
import { loadApprovals } from "@/lib/recordApprovals/server";
import { loadReleasedElements, type ReleasedElement } from "@/lib/drawings/released";
import { orderWriterFor } from "./erpOrders";
import type { DetailRow } from "./writes";
import { boardWeeks } from "./planners";
import { addDays, boardOf, elementLock, EMPTY_SHAPE, FALLBACK_HOURS, firstWeekday, hoursOfRoute, mergeShape, resolvePlanSettings, shapeOfAttrs, steelOfAttrs, weekStartOf, type OnBoard } from "./rules";
import { PLAN_STATUSES, WINDOW_WEEKS, type BoardKind, type DetailField, type DetailSource, type Opening, type PieceShape, type PlanBoard, type PlanEntry, type PlanItem, type PlanMould, type PlanProject, type PlanSettings, type PlanStatus, type SiteNeed } from "./types";

// Shared plumbing of the /api/production-plan* routes and the pages (migrations 0283 and 0286). Every query is tenant-scoped on the admin client
// (MULTI_TENANT_GUARDRAILS.md); a missing migration answers `pending`, never a crash, and any other failed read throws a PlanReadError so a broken
// read is never shown as an empty plan. Nothing runs for a workspace without the platform-admin flag `production_plan` (the gate answers 404 first).
// The tables carry a select-only member policy, so every write is made here, after the gate.

export const PLAN_MIGRATION = "supabase/migrations/0286_production_plan_v2.sql";
export { isMissingSchema };
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const MAX_ITEMS = 1000;
const MAX_ENTRY_ROWS = 20_000;
export const todayIso = (): string => new Date().toISOString().slice(0, 10);

export type PlanCtx = { admin: SupabaseClient; supabase: SupabaseClient; tenantId: string; userId: string; role: "admin" | "member"; canEdit: boolean };
export type Failure = { status: number; error: string; extra?: Record<string, unknown> };
export const needsUpdate = (): Failure => ({
  status: 503, error: "A database update is needed before the production plan can be used. Ask your administrator to apply it.",
  extra: { needsDatabaseUpdate: true, migration: PLAN_MIGRATION },
});

/** A read that failed. `pending` = the tables or columns of the migration are not there yet. */
export class PlanReadError extends Error {
  constructor(public pending: boolean, what: string) { super(pending ? "A database update is needed" : `The ${what} could not be read`); }
}
/** The answer a route gives for a thrown error: the update notice, a plain 500, or the error itself when it is not ours. */
export function failureOf(e: unknown): Failure {
  if (e instanceof PlanReadError) return e.pending ? needsUpdate() : { status: 500, error: `${e.message}. Try again in a moment.` };
  throw e;
}
/** The JSON answer of a route whose read failed (see failureOf). */
export function failureResponse(e: unknown): NextResponse {
  const f = failureOf(e);
  return NextResponse.json({ error: f.error, ...(f.extra ?? {}) }, { status: f.status });
}
const readFailed = (error: { code?: string; message?: string }, what: string): never => { throw new PlanReadError(isMissingSchema(error), what); };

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

// ── Settings ─────────────────────────────────────────────────────────────

export type PlanConfig = { settings: PlanSettings; config: Record<string, unknown>; raw: Record<string, unknown>; typeNames: Record<string, string> };

/** What the workspace saved for the module over its extension's starting values, and the type names of the item rules. */
export async function loadPlanConfig(admin: SupabaseClient, tenantId: string): Promise<PlanConfig> {
  const { data, error } = await admin.from("tenants").select("slug, config").eq("id", tenantId).maybeSingle();
  if (error) readFailed(error, "settings");
  const row = data as { slug?: string | null; config?: Record<string, unknown> | null } | null;
  const config = row?.config && typeof row.config === "object" ? row.config : {};
  const ext = await getExtension(row?.slug ?? null);
  const raw = config.production_plan && typeof config.production_plan === "object" ? (config.production_plan as Record<string, unknown>) : {};
  const types = resolveConfig(config.element_items, ext.elementItemDefaults?.() ?? null).config?.types ?? {};
  return { settings: resolvePlanSettings(raw, ext.productionPlanDefaults?.() ?? null), config, raw, typeNames: types };
}

// ── Moulds ───────────────────────────────────────────────────────────────

const MOULD_BASE = "id, name, kind, accepts, capacity_hours, erp_id, sort_order, active, board, table_no, slot, bay, casts_per_day, length_m, down_from, down_to, down_note";
export const MOULD_COLS = `${MOULD_BASE}, erp_bay`;

/** Runs a mould query with the D365 bay (0288), and once more without it while that column is not there yet. Safe for writes: a refused statement writes nothing. */
export async function withBay<T extends { error: { code?: string; message?: string } | null }>(run: (cols: string) => PromiseLike<T>): Promise<T> {
  const first = await run(MOULD_COLS);
  return first.error && isMissingSchema(first.error) && /erp_bay/.test(first.error.message ?? "") ? run(MOULD_BASE) : first;
}

const numOrNull = (v: unknown): number | null => (v === null || v === undefined || v === "" ? null : Number(v));
const dayOrNull = (v: unknown): string | null => (typeof v === "string" && v ? v.slice(0, 10) : null);

export const normaliseMould = (r: Record<string, unknown>): PlanMould => ({
  id: String(r.id), name: String(r.name), kind: String(r.kind ?? ""), accepts: Array.isArray(r.accepts) ? (r.accepts as unknown[]).map(String) : [],
  capacity_hours: Number(r.capacity_hours ?? 8), erp_id: (r.erp_id as string | null) ?? null, erp_bay: (r.erp_bay as string | null) ?? null, sort_order: Number(r.sort_order ?? 0), active: r.active !== false,
  board: r.board === "hollow_core" ? "hollow_core" : "precast",
  table_no: numOrNull(r.table_no), slot: (r.slot as string | null) ?? null, bay: (r.bay as string | null) ?? null,
  casts_per_day: Math.max(1, Number(r.casts_per_day ?? 1)), length_m: numOrNull(r.length_m),
  down_from: dayOrNull(r.down_from), down_to: dayOrNull(r.down_to), down_note: (r.down_note as string | null) ?? null,
});

export async function loadMoulds(admin: SupabaseClient, tenantId: string): Promise<{ pending: boolean; moulds: PlanMould[] }> {
  const { data, error } = await withBay((cols) => readAllPages<Record<string, unknown>>((lo, hi) => admin.from("production_moulds").select(cols).eq("tenant_id", tenantId).order("sort_order").order("name").order("id").range(lo, hi) as never));
  if (error) {
    if (isMissingSchema(error)) return { pending: true, moulds: [] };
    return readFailed(error, "moulds");
  }
  return { pending: false, moulds: (data ?? []).map(normaliseMould) };
}

/** One mould of this workspace, or null when it is not there. A foreign id from a request body never reaches a write without this. */
export async function loadMould(admin: SupabaseClient, tenantId: string, id: unknown): Promise<PlanMould | null> {
  if (typeof id !== "string" || !UUID_RE.test(id)) return null;
  const { data, error } = await withBay((cols) => admin.from("production_moulds").select(cols).eq("id", id).eq("tenant_id", tenantId).maybeSingle());
  if (error) readFailed(error, "mould");
  return data ? normaliseMould(data as unknown as Record<string, unknown>) : null;
}

/** The moulds of these ids that belong to this workspace. */
export async function loadMouldsByIds(admin: SupabaseClient, tenantId: string, ids: readonly string[]): Promise<Map<string, PlanMould>> {
  const out = new Map<string, PlanMould>();
  for (const part of chunk([...new Set(ids)].filter((x) => UUID_RE.test(x)), 100)) {
    const { data, error } = await withBay((cols) => admin.from("production_moulds").select(cols).eq("tenant_id", tenantId).in("id", part));
    if (error) readFailed(error, "moulds");
    for (const r of (data ?? []) as unknown as Record<string, unknown>[]) out.set(String(r.id), normaliseMould(r));
  }
  return out;
}

// ── Entries ──────────────────────────────────────────────────────────────

export const ENTRY_COLS = "id, project_id, element_item_id, piece_no, mould_id, plan_date, hours, volume_m3, steel_t, status, erp_state, erp_order_ref, erp_error, slot_no, length_m, thickness_mm, strands, cast_at, source";

type EntryRow = Record<string, unknown>;

export async function withLabels(admin: SupabaseClient, tenantId: string, rows: EntryRow[]): Promise<PlanEntry[]> {
  const itemIds = [...new Set(rows.map((r) => String(r.element_item_id)))];
  const items = new Map<string, { sku: string; drawing_id: string | null }>();
  for (const part of chunk(itemIds, 100)) {
    const { data, error } = await admin.from("element_items").select("id, sku, drawing_id").eq("tenant_id", tenantId).in("id", part);
    if (error) readFailed(error, "pieces");
    for (const i of (data ?? []) as { id: string; sku: string; drawing_id: string | null }[]) items.set(i.id, { sku: i.sku, drawing_id: i.drawing_id });
  }
  const drawingIds = [...new Set([...items.values()].map((i) => i.drawing_id).filter((x): x is string => !!x))];
  const numbers = new Map<string, string>();
  for (const part of chunk(drawingIds, 100)) {
    const { data, error } = await admin.from("drawings").select("id, drawing_no").eq("tenant_id", tenantId).in("id", part);
    if (error) readFailed(error, "pieces");
    for (const d of (data ?? []) as { id: string; drawing_no: string }[]) numbers.set(d.id, d.drawing_no);
  }
  return rows.map((r) => {
    const it = items.get(String(r.element_item_id));
    return {
      id: String(r.id), project_id: String(r.project_id), element_item_id: String(r.element_item_id), piece_no: Number(r.piece_no), mould_id: String(r.mould_id),
      plan_date: String(r.plan_date).slice(0, 10), hours: Number(r.hours ?? 0), volume_m3: numOrNull(r.volume_m3), steel_t: numOrNull(r.steel_t),
      status: (PLAN_STATUSES as readonly string[]).includes(String(r.status)) ? (r.status as PlanStatus) : "planned",
      erp_state: (r.erp_state as PlanEntry["erp_state"]) ?? null, erp_order_ref: (r.erp_order_ref as string | null) ?? null, erp_error: (r.erp_error as string | null) ?? null,
      slot_no: numOrNull(r.slot_no), length_m: numOrNull(r.length_m), thickness_mm: numOrNull(r.thickness_mm), strands: numOrNull(r.strands),
      cast_at: (r.cast_at as string | null) ?? null, source: r.source === "suggested" || r.source === "excel" ? r.source : "user",
      sku: it?.sku ?? "—", drawing_no: it?.drawing_id ? numbers.get(it.drawing_id) ?? null : null,
    };
  });
}

export async function loadEntries(admin: SupabaseClient, tenantId: string, f: { from?: string; to?: string; projectId?: string; ids?: readonly string[]; mouldId?: string }): Promise<{ pending: boolean; entries: PlanEntry[] }> {
  const run = (ids?: readonly string[]) => readAllPages<EntryRow>((lo, hi) => {
    let q = admin.from("production_plan_entries").select(ENTRY_COLS).eq("tenant_id", tenantId);
    if (f.from) q = q.gte("plan_date", f.from);
    if (f.to) q = q.lte("plan_date", f.to);
    if (f.projectId) q = q.eq("project_id", f.projectId);
    if (f.mouldId) q = q.eq("mould_id", f.mouldId);
    if (ids) q = q.in("id", [...ids]);
    return q.order("plan_date").order("id").range(lo, hi);
  }, { maxRows: MAX_ENTRY_ROWS });
  const rows: EntryRow[] = [];
  for (const part of f.ids ? chunk([...f.ids].filter((x) => UUID_RE.test(x)), 100) : [undefined]) {
    const { data, error } = await run(part);
    if (error) {
      if (isMissingSchema(error)) return { pending: true, entries: [] };
      return readFailed(error, "pieces");
    }
    rows.push(...(data ?? []));
  }
  return { pending: false, entries: await withLabels(admin, tenantId, rows) };
}

/** What stands on these moulds between two days: the light rows the placement rules need. */
export async function loadOnBoard(admin: SupabaseClient, tenantId: string, mouldIds: readonly string[], from: string, to: string): Promise<OnBoard[]> {
  const out: OnBoard[] = [];
  for (const part of chunk([...new Set(mouldIds)], 100)) {
    const { data, error } = await readAllPages<Record<string, unknown>>((lo, hi) =>
      admin.from("production_plan_entries").select("id, mould_id, plan_date, slot_no, length_m, thickness_mm, strands").eq("tenant_id", tenantId).in("mould_id", part).gte("plan_date", from).lte("plan_date", to).order("id").range(lo, hi));
    if (error) return readFailed(error, "board");
    for (const r of data ?? []) out.push({ id: String(r.id), mould_id: String(r.mould_id), plan_date: String(r.plan_date).slice(0, 10), slot_no: numOrNull(r.slot_no), length_m: numOrNull(r.length_m), thickness_mm: numOrNull(r.thickness_mm), strands: numOrNull(r.strands) });
  }
  return out;
}

/** The piece numbers already planned of each item. */
export async function loadUsedPieces(admin: SupabaseClient, tenantId: string, itemIds: readonly string[]): Promise<Map<string, Set<number>>> {
  const out = new Map<string, Set<number>>();
  for (const part of chunk([...new Set(itemIds)], 100)) {
    const { data, error } = await readAllPages<{ element_item_id: string; piece_no: number }>((lo, hi) =>
      admin.from("production_plan_entries").select("element_item_id, piece_no").eq("tenant_id", tenantId).in("element_item_id", part).order("id").range(lo, hi));
    if (error) return readFailed(error, "pieces");
    for (const r of data ?? []) out.set(r.element_item_id, (out.get(r.element_item_id) ?? new Set<number>()).add(Number(r.piece_no)));
  }
  return out;
}

// ── Projects and needs ───────────────────────────────────────────────────

type ProjectRow = { id: string; name: string; ref: string | null; status: string | null };

export async function loadProjectRows(admin: SupabaseClient, tenantId: string): Promise<ProjectRow[]> {
  const { data, error } = await readAllPages<ProjectRow>((lo, hi) => admin.from("contract_projects").select("id, name, ref, status").eq("tenant_id", tenantId).order("name").order("id").range(lo, hi));
  if (error) return readFailed(error, "projects");
  return data ?? [];
}
const isClosed = (p: Pick<ProjectRow, "status">) => p.status === "closed";

/** One project of this workspace, or null. */
export async function loadProject(admin: SupabaseClient, tenantId: string, id: unknown): Promise<ProjectRow | null> {
  if (typeof id !== "string" || !UUID_RE.test(id)) return null;
  const { data, error } = await admin.from("contract_projects").select("id, name, ref, status").eq("id", id).eq("tenant_id", tenantId).maybeSingle();
  if (error) readFailed(error, "project");
  return (data as ProjectRow | null) ?? null;
}

/** The days the site needs a side of a building. A missing table reads as none. */
export async function loadNeeds(admin: SupabaseClient, tenantId: string): Promise<SiteNeed[]> {
  const { data, error } = await readAllPages<Record<string, unknown>>((lo, hi) => admin.from("production_site_needs").select("project_id, building, side, need_by").eq("tenant_id", tenantId).order("id").range(lo, hi));
  if (error) {
    if (isMissingSchema(error)) return [];
    return readFailed(error, "site needs");
  }
  return (data ?? []).map((r) => ({ project_id: String(r.project_id), building: String(r.building ?? ""), side: String(r.side ?? ""), need_by: String(r.need_by).slice(0, 10) }));
}

// ── Items: what can be planned, and why not ──────────────────────────────

type ItemRow = { id: string; sku: string; project_id: string; drawing_id: string | null; revision_id: string | null; type_code: string | null; pieces: number | string; route: unknown };
export type DetailsRow = { element_item_id: string; board: string | null; width_mm: number | null; height_mm: number | null; thickness_mm: number | null; openings: unknown; strands: number | null; side: string | null; group_key: string | null; sources: unknown };
const DETAIL_COLS = "element_item_id, board, width_mm, height_mm, thickness_mm, openings, strands, side, group_key, sources";

const LETTER: Record<PlanStatus, string> = { planned: "p", released: "r", cast: "c", repair: "x" };
const SOURCE_FIELDS: DetailField[] = ["width_mm", "height_mm", "thickness_mm", "strands", "openings", "side", "board", "group_key"];

function figuresOf(hit: readonly ReleasedElement[]): { volume: number | null; steel: number | null } {
  const qty = hit.reduce((s, r) => s + r.qty, 0);
  if (!hit.length || qty <= 0) return { volume: null, steel: null };
  const vol = hit.filter((r) => r.volume_m3 !== null);
  const stl = hit.map((r) => ({ q: r.qty, s: steelOfAttrs(r.attrs) })).filter((x) => x.s !== null);
  return {
    volume: vol.length ? Math.round((vol.reduce((s, r) => s + (r.volume_m3 ?? 0) * r.qty, 0) / qty) * 1000) / 1000 : null,
    steel: stl.length ? Math.round((stl.reduce((s, x) => s + (x.s ?? 0) * x.q, 0) / qty) * 10_000) / 10_000 : null,
  };
}

export const cleanDetailSources = (v: unknown): Partial<Record<DetailField, DetailSource>> => {
  const out: Partial<Record<DetailField, DetailSource>> = {};
  if (v && typeof v === "object") for (const f of SOURCE_FIELDS) { const s = (v as Record<string, unknown>)[f]; if (s === "drawing" || s === "ai" || s === "user") out[f] = s; }
  return out;
};
const cleanStoredOpenings = (v: unknown): Opening[] | null => (Array.isArray(v) ? (v as Opening[]).filter((o) => o && [o.x, o.y, o.w, o.h].every((n) => typeof n === "number")) : null);

/** The details a planner gave an item (size, openings, strands, side, group): one row per item. A missing table reads as none. */
export async function loadItemDetails(admin: SupabaseClient, tenantId: string, itemIds?: readonly string[]): Promise<Map<string, DetailsRow>> {
  const out = new Map<string, DetailsRow>();
  const run = (ids?: readonly string[]) => readAllPages<DetailsRow>((lo, hi) => {
    let q = admin.from("production_item_details").select(DETAIL_COLS).eq("tenant_id", tenantId);
    if (ids) q = q.in("element_item_id", [...ids]);
    return q.order("element_item_id").range(lo, hi);
  });
  for (const part of itemIds ? chunk([...itemIds], 100) : [undefined]) {
    const { data, error } = await run(part);
    if (error) {
      if (isMissingSchema(error)) return out;
      return readFailed(error, "item details");
    }
    for (const r of data ?? []) out.set(r.element_item_id, r);
  }
  return out;
}

/** A saved details row in the shape the patch rules work on. */
export function detailRowOf(d: DetailsRow | undefined): DetailRow {
  if (!d) return { board: null, width_mm: null, height_mm: null, thickness_mm: null, openings: null, strands: null, side: null, group_key: null, sources: {} };
  return {
    board: d.board === "precast" || d.board === "hollow_core" ? d.board : null, width_mm: d.width_mm, height_mm: d.height_mm, thickness_mm: d.thickness_mm,
    openings: cleanStoredOpenings(d.openings), strands: d.strands, side: d.side, group_key: d.group_key, sources: cleanDetailSources(d.sources),
  };
}

export type PlanItemFilter = { projectId?: string; itemIds?: readonly string[] };

/**
 * The finished items with the pieces still to plan, the lock of their drawing and what the plan needs to show them: type, board, size and openings
 * (the released element, corrected by what a planner saved), building, level, side, the day the site needs it, group and one state letter per piece.
 * With no filter: every item of the open projects, at most 1,000. `projectId` and `itemIds` narrow it (and then a closed project is still read).
 */
export async function loadPlanItems(admin: SupabaseClient, tenantId: string, userId: string, f: PlanItemFilter = {}, pre: { cfg?: PlanConfig; projects?: ProjectRow[] } = {}): Promise<PlanItem[]> {
  const cfg = pre.cfg ?? (await loadPlanConfig(admin, tenantId));
  const projectRows = pre.projects ?? (await loadProjectRows(admin, tenantId));
  const projects = new Map(projectRows.filter((p) => (f.projectId || f.itemIds ? true : !isClosed(p))).map((p) => [p.id, p.name]));

  const list: ItemRow[] = [];
  const fetchItems = async (ids?: readonly string[]) => {
    const { data, error } = await readAllPages<ItemRow>((lo, hi) => {
      let q = admin.from("element_items").select("id, sku, project_id, drawing_id, revision_id, type_code, pieces, route").eq("tenant_id", tenantId).not("project_id", "is", null);
      if (f.projectId) q = q.eq("project_id", f.projectId);
      if (ids) q = q.in("id", [...ids]);
      return q.order("sku").order("id").range(lo, hi);
    });
    if (error) readFailed(error, "items");
    list.push(...(data ?? []));
  };
  if (f.itemIds) for (const part of chunk([...f.itemIds].filter((x) => UUID_RE.test(x)), 100)) await fetchItems(part);
  else await fetchItems();
  const rows = list.filter((r) => projects.has(r.project_id)).slice(0, MAX_ITEMS);
  if (!rows.length) return [];
  const itemIds = rows.map((r) => r.id);

  const entryRows: { element_item_id: string; piece_no: number; status: string }[] = [];
  const fetchEntries = async (ids?: readonly string[]) => {
    const { data, error } = await readAllPages<{ element_item_id: string; piece_no: number; status: string }>((lo, hi) => {
      let q = admin.from("production_plan_entries").select("element_item_id, piece_no, status").eq("tenant_id", tenantId);
      if (f.projectId) q = q.eq("project_id", f.projectId);
      if (ids) q = q.in("element_item_id", [...ids]);
      return q.order("id").range(lo, hi);
    }, { maxRows: MAX_ENTRY_ROWS });
    if (error) readFailed(error, "pieces");
    entryRows.push(...(data ?? []));
  };
  if (f.itemIds) for (const part of chunk(itemIds, 100)) await fetchEntries(part);
  else await fetchEntries();
  const taken = new Map<string, Map<number, string>>();
  for (const e of entryRows) {
    const m = taken.get(e.element_item_id) ?? new Map<number, string>();
    m.set(Number(e.piece_no), e.status);
    taken.set(e.element_item_id, m);
  }

  const drawingIds = [...new Set(rows.map((r) => r.drawing_id).filter((x): x is string => !!x))];
  const revisionIds = [...new Set(rows.map((r) => r.revision_id).filter((x): x is string => !!x))];
  const drawings = new Map<string, string>(), revisions = new Map<string, { status: string; label: string }>();
  for (const part of chunk(drawingIds, 100)) {
    const { data: d, error } = await admin.from("drawings").select("id, drawing_no").eq("tenant_id", tenantId).in("id", part);
    if (error) readFailed(error, "drawings");
    for (const x of (d ?? []) as { id: string; drawing_no: string }[]) drawings.set(x.id, x.drawing_no);
  }
  for (const part of chunk(revisionIds, 100)) {
    const { data: d, error } = await admin.from("drawing_revisions").select("id, status, rev_label").eq("tenant_id", tenantId).in("id", part);
    if (error) readFailed(error, "drawings");
    for (const x of (d ?? []) as { id: string; status: string; rev_label: string }[]) revisions.set(x.id, { status: x.status, label: x.rev_label });
  }
  const approvalKeys = new Map<string, string | null>();
  for (const r of rows) if (r.drawing_id) approvalKeys.set(r.drawing_id, r.revision_id);
  const { views } = await loadApprovals(admin, tenantId, "drawings", approvalKeys, userId);

  const projectIds = [...new Set(rows.map((r) => r.project_id))];
  const released = await loadReleasedElements(admin, { tenantId, projectId: projectIds.length === 1 ? projectIds[0] : null });
  const byCode = new Map<string, ReleasedElement[]>();
  for (const e of released.rows) if (e.element_code) { const k = `${e.drawing_id}|${e.element_code}`; byCode.set(k, [...(byCode.get(k) ?? []), e]); }
  const details = await loadItemDetails(admin, tenantId, f.itemIds ? itemIds : undefined);
  const needs = await loadNeeds(admin, tenantId);
  const needFor = (project: string, building: string, side: string) => needs.find((n) => n.project_id === project && n.building === building && n.side === side)?.need_by ?? (side ? needs.find((n) => n.project_id === project && n.building === building && n.side === "")?.need_by ?? null : null);

  return rows.map((r) => {
    const pieces = Math.max(0, Math.floor(Number(r.pieces) || 0));
    const used = taken.get(r.id);
    const planned = used?.size ?? 0;
    const rev = r.revision_id ? revisions.get(r.revision_id) : undefined;
    const view = r.drawing_id ? views.get(r.drawing_id) : undefined;
    const approval = view && !view.stale && (view.status === "pending" || view.status === "rejected" || view.status === "approved") ? view.status : null;
    const lock = elementLock({ revisionStatus: rev?.status ?? null, approval });
    const route = hoursOfRoute(r.route);
    const hit = r.drawing_id ? byCode.get(`${r.drawing_id}|${r.sku}`) ?? [] : [];
    const el = hit[0];
    const fig = figuresOf(hit);
    const d = details.get(r.id);
    const typeName = el?.element_type?.trim() || (r.type_code ? cfg.typeNames[r.type_code] ?? null : null);
    const board: BoardKind = boardOf(d?.board === "precast" || d?.board === "hollow_core" ? d.board : null, r.type_code, typeName, cfg.settings.hollowCoreTypes);
    const base: PieceShape = el ? shapeOfAttrs(el.attrs, el.length_m, board) : { ...EMPTY_SHAPE };
    const given = cleanDetailSources(d?.sources);
    const over: Partial<PieceShape> = d ? { width_mm: d.width_mm, height_mm: d.height_mm, thickness_mm: d.thickness_mm, strands: d.strands, openings: cleanStoredOpenings(d.openings) } : {};
    const merged = mergeShape(base, d ? over : null, given);
    const sources = { ...merged.sources };
    if (d?.side) sources.side = given.side ?? "user";
    if (d?.board) sources.board = given.board ?? "user";
    if (d?.group_key) sources.group_key = given.group_key ?? "user";
    const building = el?.building?.trim() || null, side = d?.side ?? null;
    const states = Array.from({ length: pieces }, (_, k) => { const st = used?.get(k + 1); return st && (st as PlanStatus) in LETTER ? LETTER[st as PlanStatus] : "."; }).join("");
    return {
      id: r.id, sku: r.sku, project_id: r.project_id, project_name: projects.get(r.project_id) ?? "", drawing_id: r.drawing_id,
      drawing_no: r.drawing_id ? drawings.get(r.drawing_id) ?? null : null, rev_label: rev?.label ?? null, type_code: r.type_code, type_name: typeName,
      pieces, planned, remaining: Math.max(0, pieces - planned), hours: route ?? FALLBACK_HOURS, hours_known: route !== null,
      volume_m3: fig.volume, steel_t: fig.steel, lock: lock?.lock ?? null, lock_why: lock?.why ?? null,
      board, shape: merged.shape, sources, building, level: el?.level?.trim() || null, side, need_by: needFor(r.project_id, building ?? "", side ?? ""),
      group_key: d?.group_key ?? null, states,
    };
  });
}

// ── The board and the project tab ────────────────────────────────────────

/** Whether this workspace can use the AI of the Ask bar and the drawing reader: a model key is set and the AI assistant module is owned. */
export async function planAiReady(ctx: Pick<PlanCtx, "supabase" | "tenantId">): Promise<boolean> {
  return aiConfigured() && (await tenantHasFeature(ctx.supabase, ctx.tenantId, "ai_assistant"));
}

const STAMPED = ["production_plan_entries", "production_moulds", "production_site_needs", "production_item_details"] as const;

/** How many rows each plan table holds and when one last changed. Null when it cannot be read: the screen then keeps the board it has. */
export async function loadStamp(admin: SupabaseClient, tenantId: string): Promise<string | null> {
  const parts = await Promise.all(STAMPED.map(async (t) => {
    const { data, count, error } = await admin.from(t).select("updated_at", { count: "exact" }).eq("tenant_id", tenantId).order("updated_at", { ascending: false }).limit(1);
    return error ? null : `${count ?? 0}@${(data?.[0] as { updated_at?: string } | undefined)?.updated_at ?? ""}`;
  }));
  return parts.includes(null) ? null : parts.join("|");
}

export async function loadBoard(ctx: PlanCtx, opts: { week?: string | null } = {}): Promise<PlanBoard> {
  // The stamp is read before the rest: a change made while the board loads leaves the stamp old, and the next check loads it again.
  const [cfg, stamp] = await Promise.all([loadPlanConfig(ctx.admin, ctx.tenantId), loadStamp(ctx.admin, ctx.tenantId)]);
  const today = todayIso();
  const weekStart = weekStartOf(opts.week ?? today, firstWeekday(cfg.settings.workingDays));
  const weeks = boardWeeks(weekStart, cfg.settings, WINDOW_WEEKS);
  const [writer, aiReady] = await Promise.all([orderWriterFor(ctx.admin, ctx.tenantId), planAiReady(ctx)]);
  const empty: PlanBoard = {
    pending: false, moulds: [], entries: [], items: [], projects: [], needs: [], settings: cfg.settings, today, weekStart, weeks,
    canEdit: ctx.canEdit, isAdmin: ctx.role === "admin", ordersWired: writer.wired, aiReady, stamp,
  };
  const [{ pending, moulds }, ent] = await Promise.all([
    loadMoulds(ctx.admin, ctx.tenantId),
    loadEntries(ctx.admin, ctx.tenantId, { from: weekStart, to: addDays(weekStart, WINDOW_WEEKS * 7 - 1) }),
  ]);
  if (pending || ent.pending) return { ...empty, pending: true };
  const projectRows = await loadProjectRows(ctx.admin, ctx.tenantId);
  const [items, needs] = await Promise.all([
    loadPlanItems(ctx.admin, ctx.tenantId, ctx.userId, {}, { cfg, projects: projectRows }),
    loadNeeds(ctx.admin, ctx.tenantId),
  ]);
  const shown = new Set([...projectRows.filter((p) => !isClosed(p)).map((p) => p.id), ...ent.entries.map((e) => e.project_id)]);
  const projects: PlanProject[] = projectRows.filter((p) => shown.has(p.id)).map((p) => ({ id: p.id, name: p.name, ref: p.ref }));
  return { ...empty, moulds, entries: ent.entries, items, projects, needs };
}

/** The numbers of the project tab: every piece of one project and the weeks it is planned in. */
export async function loadProjectPlan(admin: SupabaseClient, tenantId: string, userId: string, projectId: string): Promise<{ pending: boolean; entries: PlanEntry[]; items: PlanItem[] }> {
  const ent = await loadEntries(admin, tenantId, { projectId });
  if (ent.pending) return { pending: true, entries: [], items: [] };
  return { pending: false, entries: ent.entries, items: await loadPlanItems(admin, tenantId, userId, { projectId }) };
}
