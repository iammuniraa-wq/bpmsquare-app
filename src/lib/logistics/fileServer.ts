import "server-only";
import { randomUUID } from "node:crypto";
import type { NextResponse } from "next/server";
import { bad, dbFailure, type LgCtx } from "./server";
import { FILE_BUCKET, sniffUpload, type FileKind, type FileObject } from "./files";

/** Stores bytes under the workspace's own folder. The caller has already checked that the record is this workspace's. */
export async function saveFile(
  ctx: LgCtx, f: { object_type: FileObject; object_id: string; kind: FileKind; name: string; bytes: Uint8Array },
): Promise<{ res: NextResponse } | { id: string; name: string }> {
  const { admin, tenantId, userId } = ctx;
  const seen = sniffUpload(f.bytes, f.name);
  if ("error" in seen) return { res: bad(seen.error, 422) };
  const path = `${tenantId}/${f.object_type}/${f.object_id}/${randomUUID()}.${seen.ext}`;
  const up = await admin.storage.from(FILE_BUCKET).upload(path, f.bytes, { contentType: seen.mime });
  if (up.error) {
    console.error("[logistics file]", up.error.message);
    return { res: bad("Could not store the file. A database update may be needed.", 502) };
  }
  const name = f.name.replace(/[^\w.\- ]+/g, "_").slice(0, 120) || `file.${seen.ext}`;
  const { data, error } = await admin.from("logistics_files")
    .insert({ tenant_id: tenantId, object_type: f.object_type, object_id: f.object_id, kind: f.kind, storage_path: path, file_name: name, mime: seen.mime, size_bytes: f.bytes.length, created_by: userId })
    .select("id").single();
  if (error) {
    await admin.storage.from(FILE_BUCKET).remove([path]);
    return { res: dbFailure(error) };
  }
  return { id: (data as { id: string }).id, name };
}
