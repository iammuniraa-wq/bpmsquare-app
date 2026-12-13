import "server-only";
import { isMissingSchema, loadRevisions, loadType, type DrawingCtx } from "@/lib/drawings/server";
import type { DrawingRow, RevisionRow } from "@/lib/drawings/types";
import { autoReadKey, effectiveState, shortReason, shouldAutoRead, type AutoReadKind, type AutoReadView, type StoredAutoRead } from "./autoRead";
import { parseDrawingNumber } from "./drawingNumbers";
import { isDxfName, isPdfName, isSheetName, loadCadMapping, partOfMessage, proposeProduct, resolveProductNumber } from "./proposalServer";
import type { CadMappingConfig } from "./config";

// The read that follows a sheet upload: when a file lands on a draft revision, the same read the engineer starts with "Read the sheet" runs in
// the background, so the engineer only reviews. It reuses proposeProduct (text read only: the model is never called here, so no credits are
// spent and the file-size limits of the reader apply unchanged). It never throws and never blocks the upload. One row per revision
// (drawing_auto_reads, 0274); the table is written with the service role only, every query names the tenant.
//
// Why the upload and not the release: the proposal can only be made and edited on a DRAFT revision, so by release time the work is done.

export const AUTO_READ_MIGRATION = "supabase/migrations/0274_drawing_auto_reads.sql";

const COLS = "read_key, status, line_count, message, updated_at";
type Row = { read_key: string; status: StoredAutoRead["status"]; line_count: number | null; message: string | null; updated_at: string };

const viewOf = (r: Row): AutoReadView => ({ status: r.status, lines: r.line_count, message: r.message, updated_at: r.updated_at });

export type Loaded = { kind: "pending" } | { kind: "none" } | { kind: "ok"; row: Row };

async function loadRow(ctx: Pick<DrawingCtx, "admin" | "tenantId">, revisionId: string): Promise<Loaded> {
  const { data, error } = await ctx.admin.from("drawing_auto_reads").select(COLS).eq("tenant_id", ctx.tenantId).eq("revision_id", revisionId).maybeSingle();
  if (error) return isMissingSchema(error) ? { kind: "pending" } : { kind: "none" };
  return data ? { kind: "ok", row: data as unknown as Row } : { kind: "none" };
}

/** What the screen shows for one revision. `available: false` while the migration is pending. */
export async function autoReadState(ctx: Pick<DrawingCtx, "admin" | "tenantId">, revisionId: string): Promise<{ available: boolean; state: AutoReadView | null }> {
  const l = await loadRow(ctx, revisionId);
  if (l.kind === "pending") return { available: false, state: null };
  return { available: true, state: l.kind === "ok" ? effectiveState(viewOf(l.row), Date.now()) : null };
}

async function write(ctx: DrawingCtx, drawing: DrawingRow, rev: RevisionRow, key: string, patch: { status: Row["status"]; line_count?: number | null; message?: string | null; finished?: boolean }): Promise<boolean> {
  const now = new Date().toISOString();
  const { error } = await ctx.admin.from("drawing_auto_reads").upsert({
    tenant_id: ctx.tenantId, drawing_id: drawing.id, revision_id: rev.id, read_key: key, status: patch.status,
    line_count: patch.line_count ?? null, message: patch.message ?? null, started_at: patch.status === "reading" ? now : undefined,
    finished_at: patch.finished ? now : null, updated_at: now,
  }, { onConflict: "revision_id" });
  return !error;
}

export type Claim = { ctx: DrawingCtx; drawing: DrawingRow; rev: RevisionRow; cfg: CadMappingConfig; key: string };

/**
 * Decides whether this revision's file is to be read now and, if so, marks it "reading" before the response goes out (so the screen sees the
 * progress at once). Null: nothing to do (no sheet file, a workspace without reading rules, the same file already read, the table pending).
 */
export async function claimAutoRead(ctx: DrawingCtx, drawing: DrawingRow, rev: RevisionRow): Promise<Claim | null> {
  try {
    if (rev.status !== "draft") return null;
    const kind: AutoReadKind | null = isPdfName(rev.file_name) ? "pdf" : isDxfName(rev.file_name) ? "dxf" : null;
    if (!kind) return null;
    const key = autoReadKey(kind, rev.file_sha256);
    if (!key) return null;
    const cfg = await loadCadMapping(ctx.admin, ctx.tenantId);
    if (!cfg) return null;
    const existing = await loadRow(ctx, rev.id);
    if (existing.kind === "pending") return null;
    if (existing.kind === "ok" && !shouldAutoRead({ read_key: existing.row.read_key, status: existing.row.status, updated_at: existing.row.updated_at }, key, Date.now())) return null;

    const type = await loadType(ctx.admin, ctx.tenantId, drawing.type_id);
    const { parsed, main } = await resolveProductNumber(ctx, drawing, cfg, type?.name ?? null);
    if (parsed.skip || main) {
      await write(ctx, drawing, rev, key, { status: "skipped", message: parsed.skip ?? (main ? partOfMessage(drawing.drawing_no, parsed, main) : "Read together with its main drawing"), finished: true });
      return null;
    }
    if (!(await write(ctx, drawing, rev, key, { status: "reading" }))) return null;
    return { ctx, drawing, rev, cfg, key };
  } catch {
    return null;
  }
}

/** The read itself, run after the response. Any failure is recorded on the row; nothing is thrown. */
export async function runAutoRead(c: Claim): Promise<void> {
  const { ctx, drawing, rev, cfg, key } = c;
  try {
    const done = await proposeProduct(ctx, drawing, rev, cfg, { ai: false });
    if (done.ok) await write(ctx, drawing, rev, key, { status: "read", line_count: done.proposal.lines.length, finished: true });
    else await write(ctx, drawing, rev, key, { status: "failed", message: shortReason(done.error), finished: true });
  } catch (e) {
    try { await write(ctx, drawing, rev, key, { status: "failed", message: shortReason((e as { message?: string }).message ?? "The sheet could not be read"), finished: true }); } catch { /* the row stays "reading" and is shown as failed once it is stale */ }
  }
}

/** A read started by hand ("Read again") settles the row too, so the line on the screen never contradicts the Review view. Only an existing row changes. */
export async function noteManualRead(ctx: DrawingCtx, rev: RevisionRow, outcome: { ok: true; lines: number } | { ok: false; error: string }): Promise<void> {
  try {
    const now = new Date().toISOString();
    const patch = outcome.ok ? { status: "read", line_count: outcome.lines, message: null } : { status: "failed", line_count: null, message: shortReason(outcome.error) };
    await ctx.admin.from("drawing_auto_reads").update({ ...patch, finished_at: now, updated_at: now }).eq("tenant_id", ctx.tenantId).eq("revision_id", rev.id);
  } catch { /* best effort */ }
}

/**
 * A rebar drawing or an extra sheet that arrives AFTER its main drawing was read changes what the main drawing's review should say (the rebar
 * rows, the "No rebar drawing" warning). Reads the main drawing again when this file is its sibling. Same project and tender only, a draft
 * revision with a file only, every query names the tenant. Never throws.
 */
export async function rereadMainOf(ctx: DrawingCtx, drawing: DrawingRow, rev: RevisionRow): Promise<void> {
  try {
    if (!isDxfName(rev.file_name) && !isPdfName(rev.file_name)) return;
    const cfg = await loadCadMapping(ctx.admin, ctx.tenantId);
    if (!cfg) return;
    const type = await loadType(ctx.admin, ctx.tenantId, drawing.type_id);
    const parsed = parseDrawingNumber(drawing.drawing_no, cfg.numbers, type?.name ?? null);
    if (!parsed || parsed.skip || parsed.role === "main") return;
    const { data } = await ctx.admin.from("drawings").select("id, drawing_no, project_id, opportunity_id, current_rev_id, archived_at, type_id, title, ref").eq("tenant_id", ctx.tenantId).ilike("drawing_no", parsed.base).limit(5);
    const main = ((data ?? []) as unknown as DrawingRow[]).find((d) => !d.archived_at && d.id !== drawing.id && d.project_id === drawing.project_id && d.opportunity_id === drawing.opportunity_id && d.drawing_no.toUpperCase() === parsed.base.toUpperCase());
    if (!main) return;
    const { rows } = await loadRevisions(ctx.admin, ctx.tenantId, main.id);
    const draft = [...rows].sort((a, b) => b.rev_no - a.rev_no).find((r) => r.status === "draft" && r.file_name && isSheetName(r.file_name));
    if (!draft) return;
    const outcome = await proposeProduct(ctx, main, draft, cfg, { ai: false, force: false });
    await noteManualRead(ctx, draft, outcome.ok ? { ok: true, lines: outcome.proposal.lines.length } : { ok: false, error: outcome.error });
  } catch { /* the main drawing keeps the review it had; "Read again" refreshes it */ }
}
