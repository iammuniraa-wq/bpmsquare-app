import "server-only";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getAuthUser } from "@/lib/supabase-server";
import { logChange } from "@/lib/changeLog";
import { DRAWING_FILE_BUCKET, pathBelongsTo } from "@/lib/drawings/files";
import { isMissingSchema, type DrawingCtx, type Failure } from "@/lib/drawings/server";
import type { DrawingRow, RevisionRow } from "@/lib/drawings/types";
import { readDxf } from "./dxf";
import { INSERT_BATCH, MAX_ITEM_PAGE, MAX_READ_BYTES } from "./limits";
import { cadKindOfName, EXPORT_INSTRUCTION, sniffCad } from "./sniff";
import type { DrawingModel } from "./drawingModel";
import { EXTRACT_GROUPS, READER_ID, READER_VERSION, type DrawingInfo, type ExtractItem, type ExtractionStatus } from "./types";
import type { ExtractionView, FileView, ItemView } from "./view";

// Reads a revision's CAD file and stores the result (design section 6, step 2). Every query is tenant-scoped on the admin client; the file is
// only read after the revision was loaded for THIS tenant and its stored path was checked against this tenant's folder; a re-read of an
// unchanged file writes nothing. The tables carry a member SELECT policy only (0268), so nothing here uses a member session to write.

export const EXTRACTION_MIGRATION = "supabase/migrations/0268_drawing_extractions.sql";
export const needsExtractionUpdate = (): Failure => ({
  status: 503, error: "Extraction is not available yet. A database update is needed (migration 0268). Ask your administrator to apply it.",
  extra: { needsDatabaseUpdate: true, bundle: EXTRACTION_MIGRATION },
});

const COLS = "id, reader, reader_version, status, file_name, file_kind, file_size, file_hash, message, header, coverage, warnings, item_count, created_at, updated_at";
const ITEM_COLS = "id, seq, item_group, key, text_value, value, source, confidence, confidence_reason";

export type Loaded = { kind: "pending" } | { kind: "none" } | { kind: "ok"; extraction: ExtractionView };

export async function loadExtraction(admin: SupabaseClient, tenantId: string, revisionId: string, reader: string = READER_ID): Promise<Loaded> {
  const { data, error } = await admin.from("drawing_extractions").select(COLS).eq("tenant_id", tenantId).eq("revision_id", revisionId).eq("reader", reader).maybeSingle();
  if (error) return isMissingSchema(error) ? { kind: "pending" } : { kind: "none" };
  if (!data) return { kind: "none" };
  const r = data as Record<string, unknown>;
  return { kind: "ok", extraction: { ...(r as unknown as ExtractionView), warnings: Array.isArray(r.warnings) ? (r.warnings as string[]) : [], item_count: Number(r.item_count ?? 0), file_size: r.file_size == null ? null : Number(r.file_size) } };
}

/** What the revision's file is, for the tab: shown only for a DXF, DWG or Revit file. */
export function fileView(rev: Pick<RevisionRow, "file_name" | "file_size">): FileView {
  const size = rev.file_size == null ? null : Number(rev.file_size);
  return { name: rev.file_name, kind: cadKindOfName(rev.file_name), size, cap: MAX_READ_BYTES, tooLarge: size != null && size > MAX_READ_BYTES };
}

// ── Search ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A LIKE pattern for the search column: lower case, wildcards escaped, bounded. Null when there is nothing to search for. */
export function searchPattern(q: unknown): string | null {
  if (typeof q !== "string") return null;
  const t = q.trim().toLowerCase().slice(0, 100);
  if (!t) return null;
  return `%${t.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

const searchText = (it: ExtractItem): string => `${it.key} ${it.text} ${it.source.layer ?? ""} ${it.source.handle ?? ""} ${it.source.block ?? ""} ${it.source.layout ?? ""} ${it.source.quote ?? ""}`.toLowerCase().slice(0, 1500);

export async function listItems(admin: SupabaseClient, tenantId: string, extractionId: string, o: { group: string; q?: unknown; offset?: number; limit?: number }): Promise<{ items: ItemView[]; total: number }> {
  if (!(EXTRACT_GROUPS as readonly string[]).includes(o.group)) return { items: [], total: 0 };
  const limit = Math.min(Math.max(1, Math.floor(o.limit ?? 50)), MAX_ITEM_PAGE);
  const offset = Math.max(0, Math.floor(o.offset ?? 0));
  let query = admin.from("drawing_extract_items").select(ITEM_COLS, { count: "exact" }).eq("tenant_id", tenantId).eq("extraction_id", extractionId).eq("item_group", o.group);
  const pattern = searchPattern(o.q);
  if (pattern) query = query.ilike("search", pattern);
  const { data, count, error } = await query.order("seq", { ascending: true }).range(offset, offset + limit - 1);
  if (error) return { items: [], total: 0 };
  return { items: (data ?? []) as unknown as ItemView[], total: count ?? 0 };
}

/** A DXF handle: hexadecimal digits (some exporters use longer names). Nothing else is ever put in a filter. */
export const HANDLE_RE = /^[0-9A-Za-z]{1,32}$/;

/** Every row read from one entity: its own rows and the rows of what it owns (the attributes of an insert), across all groups, in the file's order. */
export async function listByHandle(admin: SupabaseClient, tenantId: string, extractionId: string, handle: unknown): Promise<ItemView[]> {
  if (typeof handle !== "string" || !HANDLE_RE.test(handle)) return [];
  const one = (key: "handle" | "parent") => admin.from("drawing_extract_items").select(ITEM_COLS).eq("tenant_id", tenantId).eq("extraction_id", extractionId).contains("source", { [key]: handle }).order("seq", { ascending: true }).limit(MAX_ITEM_PAGE);
  const [a, b] = await Promise.all([one("handle"), one("parent")]);
  const byId = new Map<string, ItemView>();
  for (const r of [...((a.data ?? []) as unknown as ItemView[]), ...((b.data ?? []) as unknown as ItemView[])]) byId.set(r.id, r);
  return [...byId.values()].sort((x, y) => x.seq - y.seq).slice(0, MAX_ITEM_PAGE);
}

/** Rows per group that match a search text (one count per group; without a search the stored coverage already has them). */
export async function searchCounts(admin: SupabaseClient, tenantId: string, extractionId: string, q: unknown): Promise<Record<string, number>> {
  const pattern = searchPattern(q);
  const out: Record<string, number> = {};
  await Promise.all(EXTRACT_GROUPS.map(async (g) => {
    let query = admin.from("drawing_extract_items").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId).eq("extraction_id", extractionId).eq("item_group", g);
    if (pattern) query = query.ilike("search", pattern);
    const { count } = await query;
    out[g] = count ?? 0;
  }));
  return out;
}

// ── The run ─────────────────────────────────────────────────────────────────────────────────────────────────────────

// ── The drawable geometry: one JSON file per revision, under the revision's own folder in the private drawing bucket ──────────────────────────
// The path is built here from the tenant, drawing and revision ids that the route already proved belong together; a path stored in a row is
// never used to read a file. The file is replaced by every read of a changed file and is never served as a public link.

export const drawingGeometryPath = (tenantId: string, drawingId: string, revisionId: string): string => `${tenantId}/${drawingId}/${revisionId}/extraction/drawing.json`;

async function storeDrawing(admin: SupabaseClient, tenantId: string, drawingId: string, revisionId: string, model: DrawingModel): Promise<DrawingInfo | null> {
  const path = drawingGeometryPath(tenantId, drawingId, revisionId);
  if (!pathBelongsTo(path, tenantId, drawingId, revisionId)) return null;
  const body = Buffer.from(JSON.stringify(model), "utf8");
  const { error } = await admin.storage.from(DRAWING_FILE_BUCKET).upload(path, body, { contentType: "application/json", upsert: true });
  if (error) return null;
  return { path, primitives: model.primitives, layouts: model.layouts.length, simplified: model.simplified, bytes: body.byteLength };
}

export type DrawingRead = { kind: "ok"; bytes: Uint8Array } | { kind: "none" };

/** The stored geometry of a revision, for the viewer. Only for an extraction that recorded one, and only from this revision's own folder. */
export async function loadDrawingBytes(admin: SupabaseClient, tenantId: string, drawingId: string, revisionId: string, extraction: ExtractionView): Promise<DrawingRead> {
  if (!extraction.header.drawing) return { kind: "none" };
  const path = drawingGeometryPath(tenantId, drawingId, revisionId);
  if (!pathBelongsTo(path, tenantId, drawingId, revisionId)) return { kind: "none" };
  const bytes = await bytesOf(admin, path);
  return bytes ? { kind: "ok", bytes } : { kind: "none" };
}

export type RunResult = ({ ok: true; unchanged: boolean; extraction: ExtractionView }) | ({ ok: false } & Failure);
const fail = (status: number, error: string, extra?: Record<string, unknown>): { ok: false } & Failure => ({ ok: false, status, error, ...(extra ? { extra } : {}) });

const cleanJson = <T,>(v: T): T => {
  const s = JSON.stringify(v);
  return s.includes("\\u0000") ? (JSON.parse(s.replace(/\\u0000/g, "")) as T) : v;
};

async function bytesOf(admin: SupabaseClient, path: string): Promise<Uint8Array | null> {
  const { data, error } = await admin.storage.from(DRAWING_FILE_BUCKET).download(path);
  if (error || !data) return null;
  return new Uint8Array(await data.arrayBuffer());
}

export async function runExtraction(ctx: DrawingCtx, drawing: DrawingRow, rev: RevisionRow, opts: { force?: boolean } = {}): Promise<RunResult> {
  const { admin, tenantId } = ctx;
  const fv = fileView(rev);
  if (!rev.file_path || !pathBelongsTo(rev.file_path, tenantId, drawing.id, rev.id)) return fail(422, "This revision has no file to read");
  if (!fv.kind) return fail(422, "This revision's file is not a CAD file");

  const existing = await loadExtraction(admin, tenantId, rev.id);
  if (existing.kind === "pending") return fail(needsExtractionUpdate().status, needsExtractionUpdate().error, needsExtractionUpdate().extra);

  let status: ExtractionStatus;
  let message: string | null = null;
  let header: Record<string, unknown> = {};
  let coverage: Record<string, unknown> = {};
  let warnings: string[] = [];
  let items: ExtractItem[] = [];
  let hash: string | null = rev.file_sha256 ?? null;
  let kind: string | null = fv.kind;

  if (fv.kind !== "dxf") {
    // The upload already checked that the content agrees with the extension, so a DWG or Revit file is recognised by its stored name and never downloaded.
    status = "unsupported";
    message = EXPORT_INSTRUCTION;
  } else if (fv.tooLarge) {
    status = "unreadable";
    message = `The file is ${(Number(fv.size) / 1024 / 1024).toFixed(1)} MB; files up to ${MAX_READ_BYTES / 1024 / 1024} MB are read here. It is stored as it is.`;
  } else {
    const bytes = await bytesOf(admin, rev.file_path);
    if (!bytes) return fail(404, "The file is not available");
    hash = createHash("sha256").update(bytes).digest("hex");
    if (rev.file_sha256 && rev.file_sha256 !== hash) return fail(409, "The stored file no longer matches the fingerprint taken at upload");
    if (bytes.byteLength > MAX_READ_BYTES) {
      status = "unreadable";
      message = `The file is ${(bytes.byteLength / 1024 / 1024).toFixed(1)} MB; files up to ${MAX_READ_BYTES / 1024 / 1024} MB are read here. It is stored as it is.`;
    } else {
      if (existing.kind === "ok" && existing.extraction.file_hash === hash && existing.extraction.reader_version === READER_VERSION && !opts.force) {
        return { ok: true, unchanged: true, extraction: existing.extraction };
      }
      kind = sniffCad(bytes.subarray(0, 4096)).kind;
      const out = readDxf(bytes);
      if (!out.ok) { status = out.status; message = out.message; }
      else {
        status = out.partial ? "partial" : "read"; coverage = out.coverage as unknown as Record<string, unknown>; warnings = out.warnings; items = out.items;
        const info = out.drawing.primitives > 0 ? await storeDrawing(admin, tenantId, drawing.id, rev.id, { ...out.drawing, fileHash: hash }) : null;
        if (out.drawing.primitives > 0 && !info) warnings = [...warnings, "The Drawing view could not be stored. Everything read is complete; read the file again to retry."];
        header = { ...out.header, drawing: info } as unknown as Record<string, unknown>;
      }
    }
  }

  const cov = coverage as { total?: number; read?: number; counted?: number };
  const summary = status === "read" || status === "partial"
    ? `${(cov.read ?? 0) + (cov.counted ?? 0)} of ${cov.total ?? 0} entities read${status === "partial" ? " (file ends early)" : ""}`
    : message ?? status;
  return persistExtraction(ctx, drawing, rev, existing, { reader: READER_ID, readerVersion: READER_VERSION, status, kind, size: fv.size, hash, message, header, coverage, warnings, items, summary });
}

export type ExtractionToStore = {
  reader: string; readerVersion: string; status: ExtractionStatus; kind: string | null; size: number | null; hash: string | null; message: string | null;
  header: Record<string, unknown>; coverage: Record<string, unknown>; warnings: string[]; items: ExtractItem[]; summary: string;
};

/** Replaces the reading of one reader on a revision with a new one, row by row, and logs it. Shared by the DXF reader and the sheet reader. */
export async function persistExtraction(ctx: DrawingCtx, drawing: DrawingRow, rev: RevisionRow, existing: Loaded, x: ExtractionToStore): Promise<RunResult> {
  const { admin, tenantId } = ctx;
  const { status, message, header, coverage, warnings, items } = x;
  // Replace: remove the old extraction (items first, so a cascade-less store behaves the same), then write the new one.
  if (existing.kind === "ok") {
    await admin.from("drawing_extract_items").delete().eq("tenant_id", tenantId).eq("extraction_id", existing.extraction.id);
    await admin.from("drawing_extractions").delete().eq("tenant_id", tenantId).eq("id", existing.extraction.id);
  }
  const inserted = await admin.from("drawing_extractions").insert({
    tenant_id: tenantId, drawing_id: drawing.id, revision_id: rev.id, reader: x.reader, reader_version: x.readerVersion, status,
    file_name: rev.file_name?.slice(0, 200) ?? null, file_kind: x.kind, file_size: x.size, file_hash: x.hash, message, header, coverage, warnings, item_count: 0, created_by: ctx.userId,
  }).select(COLS).single();
  if (inserted.error || !inserted.data) {
    if (isMissingSchema(inserted.error)) return fail(needsExtractionUpdate().status, needsExtractionUpdate().error, needsExtractionUpdate().extra);
    if (inserted.error?.code === "23505") return fail(409, "This file is being read right now. Try again in a moment");
    return fail(500, "The reading could not be stored");
  }
  const row = inserted.data as unknown as ExtractionView;

  for (let i = 0; i < items.length; i += INSERT_BATCH) {
    const batch = items.slice(i, i + INSERT_BATCH).map((it, j) => ({
      tenant_id: tenantId, extraction_id: row.id, seq: i + j, item_group: it.group, key: it.key.replace(/\u0000/g, ""), text_value: it.text.replace(/\u0000/g, ""),
      value: cleanJson(it.value), source: cleanJson(it.source), confidence: it.confidence, confidence_reason: it.reason.slice(0, 400), search: searchText(it).replace(/\u0000/g, ""),
    }));
    const { error } = await admin.from("drawing_extract_items").insert(batch);
    if (error) {
      await admin.from("drawing_extract_items").delete().eq("tenant_id", tenantId).eq("extraction_id", row.id);
      await admin.from("drawing_extractions").delete().eq("tenant_id", tenantId).eq("id", row.id);
      return fail(500, "The reading could not be stored");
    }
  }
  if (items.length > 0) await admin.from("drawing_extractions").update({ item_count: items.length, updated_at: new Date().toISOString() }).eq("tenant_id", tenantId).eq("id", row.id);

  const u = await getAuthUser();
  await logChange(ctx.supabase, {
    tenantId, objectType: "drawings", objectId: drawing.id, objectLabel: `${drawing.drawing_no} ${drawing.title}`.trim(), action: "update",
    actorId: u?.id ?? ctx.userId, actorEmail: u?.email ?? null,
    changes: [{ field: `${x.reader === READER_ID ? "CAD extraction" : "Sheet reading"} (${rev.rev_label})`, from: existing.kind === "ok" ? `${existing.extraction.item_count} rows` : null, to: x.summary }],
  });
  return { ok: true, unchanged: false, extraction: { ...row, item_count: items.length, warnings, header: header as ExtractionView["header"], coverage: coverage as ExtractionView["coverage"] } };
}
