import "server-only";
import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminSupabase, getAuthUser, requireTenantUser } from "@/lib/supabase-server";
import { tenantHasFeature } from "@/lib/tenant";
import { canEditWorkcenter, canViewWorkcenter, resolvePermissions } from "@/lib/permissions";
import { isMissingSchema } from "@/lib/tender/server";
import { logChange, type ChangeEntry, type ChangeLogAction } from "@/lib/changeLog";
import { loadActorNames } from "@/lib/actorNames";
import { personLabel } from "@/lib/personName";
import { readAllPages } from "@/lib/pagedRead";
import { chunk } from "@/lib/erpInsights/pure";
import { resolveQualitySettings } from "./settings";
import { checkEvent, type PieceEvent } from "./pieceState";
import { pieceKey } from "./today";
import { isUuid, pieceCodes, type SubjectInput } from "./writes";
import type { OwnerType, QualitySettings, QualityStage } from "./types";

// Shared plumbing of the /api/quality routes and pages (migration 0291). Every query is on the admin client and tenant-scoped
// (MULTI_TENANT_GUARDRAILS.md): the tables carry a SELECT-only member policy, so every write is made here, after the gate. A missing
// migration answers `pending`, never a crash. Nothing runs for a workspace without the platform-admin flag `quality` (the gate answers 404).

export const QUALITY_MIGRATION = "supabase/migrations/0291_quality.sql";
export { isMissingSchema };

export type QualityCtx = { admin: SupabaseClient; supabase: SupabaseClient; tenantId: string; userId: string; role: "admin" | "member"; canEdit: boolean };
export type Failure = { status: number; error: string; extra?: Record<string, unknown> };

export const needsUpdate = (): Failure => ({
  status: 503, error: "A database update is needed before Quality can be used. Ask your administrator to apply it.",
  extra: { needsDatabaseUpdate: true, migration: QUALITY_MIGRATION },
});

export class QualityReadError extends Error {
  constructor(public pending: boolean, what: string) { super(pending ? "A database update is needed" : `The ${what} could not be read`); }
}
export function failureOf(e: unknown): Failure {
  if (e instanceof QualityReadError) return e.pending ? needsUpdate() : { status: 500, error: `${e.message}. Try again in a moment.` };
  throw e;
}
export const answer = (f: Failure): NextResponse => NextResponse.json({ error: f.error, ...(f.extra ?? {}) }, { status: f.status });
export const failureResponse = (e: unknown): NextResponse => answer(failureOf(e));
export const refuse = (error: string, status = 422): NextResponse => NextResponse.json({ error }, { status });
export const notFoundResponse = (): NextResponse => refuse("Not found", 404);

export function readFailed(error: { code?: string; message?: string }, what: string): never {
  throw new QualityReadError(isMissingSchema(error), what);
}
/** The answer to a refused write. */
export function writeFailed(error: { code?: string; message?: string } | null, what: string): NextResponse {
  if (isMissingSchema(error)) return answer(needsUpdate());
  console.error(`[quality] ${what} failed`, error?.message);
  return refuse(`The ${what} could not be saved. Try again.`, 500);
}

/** The gate every route starts with: a member of a workspace that owns the module and may open it. `write` also needs the edit grant. */
export async function openQualityRequest(opts: { write?: boolean; admin?: boolean } = {}): Promise<{ ok: true; req: QualityCtx } | ({ ok: false } & Failure)> {
  let ctx;
  try {
    ctx = await requireTenantUser();
  } catch (e: unknown) {
    const err = e as { status?: number; message?: string };
    return { ok: false, status: err.status ?? 401, error: err.message ?? "Unauthorized" };
  }
  const { supabase, tenantId, userId, role } = ctx;
  const notFound = { ok: false as const, status: 404, error: "Not found" };
  if (!(await tenantHasFeature(supabase, tenantId, "quality"))) return notFound;
  const perms = await resolvePermissions(supabase, tenantId, userId, role);
  if (!canViewWorkcenter(perms, "quality")) return notFound;
  const canEdit = canEditWorkcenter(perms, "quality");
  if (opts.admin && role !== "admin") return { ok: false, status: 403, error: "Only a workspace admin can do this" };
  if (opts.write && !canEdit) return { ok: false, status: 403, error: "You can view Quality but not change it" };
  return { ok: true, req: { admin: createAdminSupabase(), supabase, tenantId, userId, role, canEdit } };
}

export async function loadQualitySettings(admin: SupabaseClient, tenantId: string): Promise<{ settings: QualitySettings; config: Record<string, unknown>; raw: Record<string, unknown> }> {
  const { data, error } = await admin.from("tenants").select("config").eq("id", tenantId).maybeSingle();
  if (error) readFailed(error, "settings");
  const config = ((data as { config?: Record<string, unknown> | null } | null)?.config ?? {}) as Record<string, unknown>;
  const raw = (config.quality && typeof config.quality === "object" ? config.quality : {}) as Record<string, unknown>;
  return { settings: resolveQualitySettings(raw), config, raw };
}

/** The production plan is used only when the workspace has the module and its tables are there. Never throws. */
export async function planAvailable(admin: SupabaseClient, tenantId: string): Promise<boolean> {
  try {
    if (!(await tenantHasFeature(admin, tenantId, "production_plan"))) return false;
    const { error } = await admin.from("production_plan_entries").select("id").eq("tenant_id", tenantId).limit(1);
    return !error;
  } catch {
    return false;
  }
}

// ── Who, and the history ─────────────────────────────────────────────────

export async function actorOf(req: QualityCtx): Promise<{ actorId: string; actorEmail: string | null; name: string }> {
  const user = await getAuthUser();
  const names = await loadActorNames(req.admin, req.tenantId, [req.userId]);
  return { actorId: user?.id ?? req.userId, actorEmail: user?.email ?? null, name: personLabel(names.get(req.userId), user, "A member") };
}

/** Signatures stored before a name was known hold the e-mail address: they are shown as the person's name. */
export async function signerNames<T>(req: QualityCtx, rows: readonly T[], userId: (r: T) => string | null, stored: (r: T) => string | null): Promise<(string | null)[]> {
  const unnamed = rows.filter((r) => stored(r)?.includes("@"));
  if (!unnamed.length) return rows.map(stored);
  const names = await loadActorNames(req.admin, req.tenantId, unnamed.map(userId));
  return Promise.all(rows.map(async (r) => {
    const value = stored(r), id = userId(r);
    if (!value?.includes("@")) return value;
    const known = id ? names.get(id) : undefined;
    const login = known || !id ? null : (await req.admin.auth.admin.getUserById(id)).data.user;
    return personLabel(known, login ?? { email: value }, value);
  }));
}

export async function log(req: QualityCtx, objectType: string, objectId: string, label: string | null, action: ChangeLogAction, changes?: ChangeEntry[]): Promise<void> {
  const who = await actorOf(req);
  await logChange(req.supabase, { tenantId: req.tenantId, objectType, objectId, objectLabel: label, action, actorId: who.actorId, actorEmail: who.actorEmail, changes });
}

// ── Records ──────────────────────────────────────────────────────────────

export const TEMPLATE_COLS = "id, name, code, stage, product_group, definition, version, active, starter_key, created_at, updated_at";
export const CHECK_COLS = "id, ref, client_id, template_id, template_name, template_version, stage, definition, status, outcome, result, signoffs, comment, check_date, project_id, project_label, place_label, bay_label, source_type, source_id, source_ref, recheck_of, rfi_status, rfi, submitted_by, submitted_at, done_at, cancel_reason, cancelled_at, custom_data, created_by, created_at, updated_at";
export const CHECK_LIST_COLS = "id, ref, template_name, stage, status, outcome, check_date, project_id, project_label, place_label, rfi_status, rfi, submitted_at, created_by";
export const SAMPLE_COLS = "id, ref, status, project_id, project_label, mix_ref, cast_date, place_label, shift, specimen, diameter_mm, height_mm, side_mm, required_mpa, ages, specimens_per_age, slump_mm, concrete_temp_c, air_temp_c, note, check_id, cancel_reason, custom_data, created_by, created_at";
export const RESULT_COLS = "id, sample_id, age_days, specimen_no, tested_on, weight_g, load_kn, strength_mpa, density_kg_m3";
export const NCR_COLS = "id, ref, status, title, description, raised_by, raised_dept, against_dept, cause, project_id, project_label, check_id, check_item, sample_id, disposition, disposition_note, correction, correction_owner, correction_target, correction_done, root_cause, corrective_action, corrective_owner, corrective_target, corrective_done, cost_amount, cost_note, hold, approvals, closed_at, cancel_reason, custom_data, created_at, updated_at";

export type Row = Record<string, unknown>;

/** One record of this workspace, or null. A foreign id from a request never reaches a write without this. */
export async function loadOne<T = Row>(admin: SupabaseClient, tenantId: string, table: string, cols: string, id: unknown): Promise<T | null> {
  if (!isUuid(id)) return null;
  const { data, error } = await admin.from(table).select(cols).eq("id", id).eq("tenant_id", tenantId).maybeSingle();
  if (error) readFailed(error, "record");
  return (data as T | null) ?? null;
}

export type SubjectRow = { id: string; owner_type: OwnerType; owner_id: string; position: number; label: string; element_item_id: string | null; piece_no: number | null; plan_entry_id: string | null; outcome: "pass" | "fail" | null };
const SUBJECT_COLS = "id, owner_type, owner_id, position, label, element_item_id, piece_no, plan_entry_id, outcome";

export async function loadSubjects(admin: SupabaseClient, tenantId: string, ownerType: OwnerType, ownerIds: readonly string[]): Promise<SubjectRow[]> {
  const out: SubjectRow[] = [];
  for (const part of chunk([...ownerIds], 100)) {
    const { data, error } = await readAllPages<SubjectRow>((lo, hi) => admin.from("quality_subjects").select(SUBJECT_COLS).eq("tenant_id", tenantId).eq("owner_type", ownerType).in("owner_id", part).order("position").order("id").range(lo, hi));
    if (error) readFailed(error, "pieces");
    out.push(...(data ?? []));
  }
  return out;
}

export type ResolvedSubject = { label: string; element_item_id: string | null; piece_no: number | null; plan_entry_id: string | null };
export type Resolved = { subjects: ResolvedSubject[]; project_id: string | null; place_label: string | null; bay_label: string | null; fromPlan: boolean };

/** This workspace's element items by code. Empty where there are none to match, so a typed label stays a label. */
async function itemsByCode(admin: SupabaseClient, tenantId: string, codes: readonly string[]): Promise<Map<string, { id: string; pieces: number | string | null }>> {
  if (!codes.length) return new Map();
  const { data, error } = await admin.from("element_items").select("id, sku, pieces").eq("tenant_id", tenantId).in("sku", [...new Set(codes)]);
  if (error) {
    if (!isMissingSchema(error)) readFailed(error, "items");
    return new Map();
  }
  return new Map(((data ?? []) as { id: string; sku: string; pieces: number | null }[]).map((i) => [i.sku, i]));
}

/** Turns what the screen sent into subject rows, proving every id belongs to this workspace. */
export async function resolveSubjects(admin: SupabaseClient, tenantId: string, inputs: readonly SubjectInput[]): Promise<{ ok: true; value: Resolved } | { ok: false; error: string }> {
  const out: Resolved = { subjects: [], project_id: null, place_label: null, bay_label: null, fromPlan: false };
  const needsPlan = inputs.some((s) => "plan_entry_id" in s);
  if (needsPlan && !(await planAvailable(admin, tenantId))) return { ok: false, error: "The production plan is not available in this workspace" };
  const typed = await itemsByCode(admin, tenantId, inputs.flatMap((s) => ("label" in s ? pieceCodes(s.label).map((c) => c.sku) : [])));
  for (const s of inputs) {
    if ("label" in s) {
      // A piece code typed by hand counts for that piece like a picked one.
      const hit = pieceCodes(s.label).find((c) => typed.has(c.sku));
      const item = hit ? typed.get(hit.sku)! : null;
      out.subjects.push({ label: s.label, element_item_id: item?.id ?? null, piece_no: item ? hit!.pieceNo ?? (Number(item.pieces) === 1 ? 1 : null) : null, plan_entry_id: null });
      continue;
    }
    let itemId: string;
    let pieceNo: number;
    let entryId: string | null = null;
    if ("plan_entry_id" in s) {
      const { data } = await admin.from("production_plan_entries").select("id, element_item_id, piece_no, project_id, mould_id").eq("id", s.plan_entry_id).eq("tenant_id", tenantId).maybeSingle();
      const e = data as { id: string; element_item_id: string; piece_no: number; project_id: string | null; mould_id: string | null } | null;
      if (!e) return { ok: false, error: "A planned piece was not found" };
      itemId = e.element_item_id;
      pieceNo = Number(e.piece_no);
      entryId = e.id;
      out.fromPlan = true;
      out.project_id ??= e.project_id;
      if (e.mould_id && !out.place_label) {
        const mould = await admin.from("production_moulds").select("name, bay").eq("id", e.mould_id).eq("tenant_id", tenantId).maybeSingle();
        const m = mould.data as { name: string; bay: string | null } | null;
        out.place_label = m?.name ?? null;
        out.bay_label = m?.bay ?? null;
      }
    } else {
      itemId = s.element_item_id;
      pieceNo = s.piece_no;
    }
    const { data: item, error } = await admin.from("element_items").select("id, sku").eq("id", itemId).eq("tenant_id", tenantId).maybeSingle();
    if (error || !item) return { ok: false, error: "A piece was not found" };
    out.subjects.push({ label: `${(item as { sku: string }).sku} #${pieceNo}`, element_item_id: itemId, piece_no: pieceNo, plan_entry_id: entryId });
  }
  return { ok: true, value: out };
}

export async function insertSubjects(admin: SupabaseClient, tenantId: string, ownerType: OwnerType, ownerId: string, subjects: readonly ResolvedSubject[]): Promise<{ code?: string; message: string } | null> {
  if (!subjects.length) return null;
  const { error } = await admin.from("quality_subjects").insert(subjects.map((s, i) => ({ ...s, tenant_id: tenantId, owner_type: ownerType, owner_id: ownerId, position: i })));
  return error;
}

/** A contract project of this workspace (only where that module is on), with the text the record keeps. */
export async function projectFor(admin: SupabaseClient, tenantId: string, projectId: string): Promise<{ label: string } | null> {
  if (!isUuid(projectId) || !(await tenantHasFeature(admin, tenantId, "contract_projects"))) return null;
  const { data } = await admin.from("contract_projects").select("ref, name").eq("id", projectId).eq("tenant_id", tenantId).maybeSingle();
  const p = data as { ref: string | null; name: string } | null;
  return p ? { label: [p.ref, p.name].filter(Boolean).join(" · ").slice(0, 200) } : null;
}

export type FileRow = { id: string; owner_type: OwnerType; owner_id: string; item_id: string | null; subject_id: string | null; row_no: number | null; kind: "photo" | "signature" | "document"; mime_type: string | null };
export const FILE_COLS = "id, owner_type, owner_id, item_id, subject_id, row_no, kind, mime_type";

export async function loadFiles(admin: SupabaseClient, tenantId: string, ownerType: OwnerType, ownerId: string): Promise<FileRow[]> {
  const { data, error } = await admin.from("quality_files").select(FILE_COLS).eq("tenant_id", tenantId).eq("owner_type", ownerType).eq("owner_id", ownerId).order("created_at").limit(200);
  if (error) readFailed(error, "photos");
  return (data ?? []) as FileRow[];
}

// ── Piece state ──────────────────────────────────────────────────────────

/** Everything that says something about the pieces of these element items, keyed by `item|piece`. */
export async function loadPieceEvents(admin: SupabaseClient, tenantId: string, elementItemIds: readonly string[]): Promise<Map<string, PieceEvent[]>> {
  const out = new Map<string, PieceEvent[]>();
  const push = (key: string, e: PieceEvent) => { const list = out.get(key); if (list) list.push(e); else out.set(key, [e]); };
  const subjects: SubjectRow[] = [];
  for (const part of chunk([...new Set(elementItemIds)].filter(isUuid), 100)) {
    const { data, error } = await readAllPages<SubjectRow>((lo, hi) => admin.from("quality_subjects").select(SUBJECT_COLS).eq("tenant_id", tenantId).in("element_item_id", part).order("id").range(lo, hi));
    if (error) readFailed(error, "pieces");
    subjects.push(...(data ?? []));
  }
  const byOwner = async (table: string, cols: string, type: OwnerType): Promise<Map<string, Row>> => {
    const ids = [...new Set(subjects.filter((s) => s.owner_type === type).map((s) => s.owner_id))];
    const map = new Map<string, Row>();
    for (const part of chunk(ids, 100)) {
      const { data, error } = await admin.from(table).select(cols).eq("tenant_id", tenantId).in("id", part);
      if (error) readFailed(error, "pieces");
      for (const r of (data ?? []) as unknown as Row[]) map.set(String(r.id), r);
    }
    return map;
  };
  const [checks, samples, ncrs] = await Promise.all([
    byOwner("quality_checks", "id, ref, status, stage, rfi_status, submitted_at", "check"),
    byOwner("quality_test_samples", "id, ref, status", "sample"),
    byOwner("quality_ncrs", "id, ref, status, hold, disposition", "ncr"),
  ]);
  for (const s of subjects) {
    if (!s.element_item_id || !s.piece_no) continue;
    const key = pieceKey(s.element_item_id, s.piece_no);
    if (s.owner_type === "check") {
      const c = checks.get(s.owner_id) as { ref: string | null; status: string; stage: QualityStage; rfi_status: string; submitted_at: string | null } | undefined;
      const e = c ? checkEvent(c, s.outcome) : null;
      if (e) push(key, e);
    } else if (s.owner_type === "sample") {
      const t = samples.get(s.owner_id) as { ref: string | null; status: string } | undefined;
      if (t && t.status !== "cancelled") push(key, { kind: "sample", status: t.status as "open" | "passed" | "failed", ref: t.ref ?? "A test" });
    } else {
      const n = ncrs.get(s.owner_id) as { ref: string | null; status: string; hold: boolean; disposition: null } | undefined;
      if (n && n.status !== "cancelled") push(key, { kind: "ncr", open: n.status === "open" || n.status === "in_approval", hold: n.hold, disposition: n.disposition, ref: n.ref ?? "An NCR" });
    }
  }
  if (await planAvailable(admin, tenantId)) {
    for (const part of chunk([...new Set(elementItemIds)].filter(isUuid), 100)) {
      const { data } = await admin.from("production_plan_entries").select("element_item_id, piece_no").eq("tenant_id", tenantId).eq("status", "cast").in("element_item_id", part);
      for (const e of (data ?? []) as { element_item_id: string; piece_no: number }[]) push(pieceKey(e.element_item_id, e.piece_no), { kind: "cast" });
    }
  }
  return out;
}
