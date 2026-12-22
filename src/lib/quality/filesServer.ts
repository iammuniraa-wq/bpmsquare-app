import "server-only";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { evidencePath, evidenceProblem, pathBelongsTo, sniffEvidence } from "@/lib/site/files";
import { isObj, isUuid } from "./writes";
import type { OwnerType } from "./types";

// Photos, signatures and proof files of Quality: a private bucket, a row per file, 60-second signed links only.

export const QUALITY_BUCKET = "quality-evidence";

export type Upload = { bytes: Buffer; name: string };
export type QualityBody = { body: Record<string, unknown>; files: File[]; signature: File | null; proof: File | null };

/** JSON, or a form with the data as a JSON string in `payload` and the files as `photos`, `signature` or `proof`. */
export async function readQualityBody(request: Request): Promise<QualityBody> {
  const none: QualityBody = { body: {}, files: [], signature: null, proof: null };
  if ((request.headers.get("content-type") ?? "").includes("multipart/form-data")) {
    const form = await request.formData().catch(() => null);
    if (!form) return none;
    let body: Record<string, unknown> = {};
    const raw = form.get("payload");
    if (typeof raw === "string") {
      try { const j: unknown = JSON.parse(raw); if (isObj(j)) body = j; } catch { /* an empty body is refused by the validator */ }
    }
    const one = (key: string): File | null => { const f = form.get(key); return f && typeof f !== "string" ? f : null; };
    return { body, files: form.getAll("photos").filter((f): f is File => typeof f !== "string").slice(0, 31), signature: one("signature"), proof: one("proof") };
  }
  const json: unknown = await request.json().catch(() => null);
  return { ...none, body: isObj(json) ? json : {} };
}

/** Each file checked by its first bytes, never by the name or type the phone claimed. */
export async function checkUploads(files: readonly File[], opts: { imageOnly?: boolean } = {}): Promise<{ ok: true; items: Upload[] } | { ok: false; error: string }> {
  const items: Upload[] = [];
  for (const f of files) {
    const bytes = Buffer.from(await f.arrayBuffer());
    const problem = evidenceProblem({ name: f.name, size: f.size }, bytes, opts);
    if (problem) return { ok: false, error: problem };
    items.push({ bytes, name: f.name });
  }
  return { ok: true, items };
}

export type FileTarget = { tenantId: string; userId: string; ownerType: OwnerType; ownerId: string; kind: "photo" | "signature" | "document"; item_id?: string | null; subject_id?: string | null; row_no?: number | null };

/** All or nothing: a failure removes what was stored. */
export async function storeFiles(admin: SupabaseClient, target: FileTarget, items: readonly Upload[]): Promise<{ ok: true; ids: string[] } | { ok: false; error: string }> {
  const done: { id: string; path: string }[] = [];
  const undo = async () => {
    if (!done.length) return;
    await admin.storage.from(QUALITY_BUCKET).remove(done.map((d) => d.path)).catch(() => {});
    await admin.from("quality_files").delete().eq("tenant_id", target.tenantId).in("id", done.map((d) => d.id));
  };
  for (const it of items) {
    const type = sniffEvidence(it.bytes);
    if (!type) { await undo(); return { ok: false, error: "A file is not a photo or PDF" }; }
    const id = randomUUID();
    const path = evidencePath(target.tenantId, `${target.ownerType}`, target.ownerId, id, type.ext);
    const up = await admin.storage.from(QUALITY_BUCKET).upload(path, it.bytes, { contentType: type.mime, upsert: false });
    if (up.error) { await undo(); return { ok: false, error: "A file could not be saved. Try again" }; }
    done.push({ id, path });
    const ins = await admin.from("quality_files").insert({
      id, tenant_id: target.tenantId, owner_type: target.ownerType, owner_id: target.ownerId, kind: target.kind,
      item_id: target.item_id ?? null, subject_id: target.subject_id ?? null, row_no: target.row_no ?? null,
      storage_path: path, mime_type: type.mime, size_bytes: it.bytes.length, created_by: target.userId,
    });
    if (ins.error) { await undo(); return { ok: false, error: "A file could not be recorded. Try again" }; }
  }
  return { ok: true, ids: done.map((d) => d.id) };
}

/** Deletes rows, and the stored object when no other row (an NCR's copy of a check photo) still names it. */
export async function removeFiles(admin: SupabaseClient, tenantId: string, ownerType: OwnerType, ownerId: string, fileId?: string): Promise<boolean> {
  let q = admin.from("quality_files").select("id, storage_path").eq("tenant_id", tenantId).eq("owner_type", ownerType).eq("owner_id", ownerId);
  if (fileId) q = q.eq("id", fileId);
  const { data } = await q.limit(200);
  const rows = (data ?? []) as { id: string; storage_path: string }[];
  if (!rows.length) return false;
  const del = await admin.from("quality_files").delete().eq("tenant_id", tenantId).in("id", rows.map((r) => r.id));
  if (del.error) return false;
  const paths = rows.map((r) => r.storage_path);
  const still = await admin.from("quality_files").select("storage_path").eq("tenant_id", tenantId).in("storage_path", paths);
  const kept = new Set(((still.data ?? []) as { storage_path: string }[]).map((r) => r.storage_path));
  const gone = paths.filter((p) => !kept.has(p) && pathBelongsTo(tenantId, p));
  if (gone.length) await admin.storage.from(QUALITY_BUCKET).remove(gone).catch(() => {});
  return true;
}

/** A 60-second link to one file of THIS workspace whose record still exists, or null. */
export async function signedLink(admin: SupabaseClient, tenantId: string, fileId: string): Promise<string | null> {
  if (!isUuid(fileId)) return null;
  const { data } = await admin.from("quality_files").select("storage_path, owner_type, owner_id").eq("id", fileId).eq("tenant_id", tenantId).maybeSingle();
  const f = data as { storage_path: string; owner_type: OwnerType; owner_id: string } | null;
  if (!f || !pathBelongsTo(tenantId, f.storage_path)) return null;
  const table = f.owner_type === "check" ? "quality_checks" : f.owner_type === "sample" ? "quality_test_samples" : "quality_ncrs";
  const owner = await admin.from(table).select("id").eq("id", f.owner_id).eq("tenant_id", tenantId).maybeSingle();
  if (!owner.data) return null;
  const { data: signed, error } = await admin.storage.from(QUALITY_BUCKET).createSignedUrl(f.storage_path, 60);
  return error || !signed ? null : signed.signedUrl;
}
