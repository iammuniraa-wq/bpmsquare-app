import "server-only";

import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isOwnStoragePath } from "@/lib/storagePath";
import { imageKindFromBytes } from "@/lib/imageSniff";
import type { WfmScope } from "./scope";

// An employee's optional profile picture (owner decision 2026-12-27; design docs/design/bim-wfm-paging-photo-timesheets.md §3).
//
// It is NOT the face-match reference and must never become one: an uploaded picture is self-supplied, so if it
// could reach face match anyone could enrol somebody else's face. This module never imports lib/wfm/face* (a test
// asserts it), keeps its own folder and table, and never reads an enrolment frame or a punch selfie.
//
// Table wfm_employee_photos (0294) is service-role only; files sit in the private wfm bucket under
// {tenant_id}/profile-photo/{employee_id}/. Every path is checked with isOwnStoragePath before the service role
// touches it, whatever the row says.

export const PHOTO_BUCKET = "wfm";
export const PHOTO_FOLDER = "profile-photo";
export const MAX_PHOTO_BYTES = 1024 * 1024;
const MAX_INPUT_PIXELS = 16_000_000;
const FULL_PX = 512;
const THUMB_PX = 96;

type PgError = { code?: string; message?: string } | null | undefined;

/** The table is missing while 0294 is pending: photos are off, never a crash. */
export function isPhotoTableMissing(err: PgError): boolean {
  if (!err) return false;
  if (err.code === "42P01" || err.code === "PGRST205") return true;
  const m = err.message ?? "";
  return /wfm_employee_photos/.test(m) && /does not exist|schema cache/.test(m);
}

export type PhotoVersions = { enabled: boolean; versions: Map<string, number> };

/** Photo version (updated_at, epoch seconds) per employee that has one. Ids are read in chunks so a long list stays a short URL. */
export async function readPhotoVersions(admin: SupabaseClient, tenantId: string, employeeIds?: string[]): Promise<PhotoVersions> {
  const versions = new Map<string, number>();
  if (employeeIds && employeeIds.length === 0) {
    const { error } = await admin.from("wfm_employee_photos").select("employee_id").eq("tenant_id", tenantId).limit(1);
    return { enabled: !isPhotoTableMissing(error), versions };
  }
  const chunks: (string[] | null)[] = [];
  if (!employeeIds) chunks.push(null);
  else for (let i = 0; i < employeeIds.length; i += 200) chunks.push(employeeIds.slice(i, i + 200));
  for (const ids of chunks) {
    let q = admin.from("wfm_employee_photos").select("employee_id, updated_at").eq("tenant_id", tenantId);
    if (ids) q = q.in("employee_id", ids);
    const { data, error } = await q.limit(5000);
    if (error) {
      if (isPhotoTableMissing(error)) return { enabled: false, versions };
      console.error("profile photo: version read failed:", error.message);
      return { enabled: true, versions };
    }
    for (const r of (data ?? []) as { employee_id: string; updated_at: string }[]) {
      versions.set(r.employee_id, Math.floor(new Date(r.updated_at).getTime() / 1000));
    }
  }
  return { enabled: true, versions };
}

type Caller = { role: "admin" | "member"; isSupervisor: boolean; employee: { id: string } | null };

/** Own photo, a supervisor's people (resolveWfmScope), or anyone in the workspace for an admin. */
export function canManagePhoto(caller: Caller, scope: WfmScope | null, employeeId: string): boolean {
  if (caller.role === "admin") return true;
  if (caller.employee?.id === employeeId) return true;
  if (!caller.isSupervisor || !scope) return false;
  return scope.unrestricted || (scope.employeeIds ?? []).includes(employeeId);
}

/** Who may see it: the same people. A plain employee never sees a colleague's photo. */
export const canViewPhoto = canManagePhoto;

export class PhotoError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

/** Validates and re-encodes an upload: 1 MB cap before decoding, magic bytes, 16 MP pixel cap, EXIF dropped. */
export async function preparePhoto(bytes: Uint8Array): Promise<{ full: Buffer; thumb: Buffer }> {
  if (bytes.byteLength === 0) throw new PhotoError("Choose a photo.", 400);
  if (bytes.byteLength > MAX_PHOTO_BYTES) throw new PhotoError("That photo is over 1 MB.", 413);
  if (!imageKindFromBytes(bytes)) throw new PhotoError("Use a JPEG, PNG or WebP photo.", 415);
  // Loaded here, not at the top: this module is imported by list payloads that only read versions.
  const { default: sharp } = await import("sharp");
  try {
    const base = () => sharp(bytes, { limitInputPixels: MAX_INPUT_PIXELS, failOn: "error" }).rotate();
    const [full, thumb] = await Promise.all([
      base().resize(FULL_PX, FULL_PX, { fit: "cover" }).webp({ quality: 82 }).toBuffer(),
      base().resize(THUMB_PX, THUMB_PX, { fit: "cover" }).webp({ quality: 80 }).toBuffer(),
    ]);
    return { full, thumb };
  } catch {
    throw new PhotoError("That photo could not be read. Try another one.", 415);
  }
}

const ownPath = (p: unknown, tenantId: string, employeeId: string): p is string =>
  isOwnStoragePath(p, tenantId, PHOTO_FOLDER, employeeId);

/** Stores a new photo and only then removes the old files. On a failed row write the new files are removed again. */
export async function storeProfilePhoto(
  admin: SupabaseClient, tenantId: string, employeeId: string, bytes: Uint8Array, userId: string | null,
): Promise<{ photo_v: number }> {
  const { data: existing, error: readErr } = await admin
    .from("wfm_employee_photos").select("storage_path, thumb_path")
    .eq("tenant_id", tenantId).eq("employee_id", employeeId).maybeSingle();
  if (readErr) {
    if (isPhotoTableMissing(readErr)) throw new PhotoError("Profile photos are not switched on for this workspace yet.", 503);
    throw new PhotoError("Could not save the photo.", 500);
  }
  const { full, thumb } = await preparePhoto(bytes);
  const id = randomUUID();
  const storage_path = `${tenantId}/${PHOTO_FOLDER}/${employeeId}/${id}.webp`;
  const thumb_path = `${tenantId}/${PHOTO_FOLDER}/${employeeId}/${id}_t.webp`;
  const dropNew = () => admin.storage.from(PHOTO_BUCKET).remove([storage_path, thumb_path]);
  const put = async (path: string, body: Buffer) =>
    admin.storage.from(PHOTO_BUCKET).upload(path, body, { contentType: "image/webp", upsert: false });
  const [a, b] = await Promise.all([put(storage_path, full), put(thumb_path, thumb)]);
  if (a.error || b.error) {
    await dropNew();
    throw new PhotoError("Could not save the photo.", 500);
  }
  const updated_at = new Date().toISOString();
  const { error: writeErr } = await admin.from("wfm_employee_photos").upsert(
    { employee_id: employeeId, tenant_id: tenantId, storage_path, thumb_path, updated_at, updated_by: userId },
    { onConflict: "employee_id" },
  );
  if (writeErr) {
    await dropNew();
    throw new PhotoError("Could not save the photo.", 500);
  }
  const old = [existing?.storage_path, existing?.thumb_path].filter((p): p is string => ownPath(p, tenantId, employeeId));
  if (old.length > 0) {
    const { error } = await admin.storage.from(PHOTO_BUCKET).remove(old);
    if (error) console.error("profile photo: old file delete failed:", error.message);
  }
  return { photo_v: Math.floor(new Date(updated_at).getTime() / 1000) };
}

/** Removes the files (own folder only) and the row. Quiet when there is none or the table is missing. */
export async function removeProfilePhoto(admin: SupabaseClient, tenantId: string, employeeId: string): Promise<boolean> {
  const { data: row, error } = await admin
    .from("wfm_employee_photos").select("storage_path, thumb_path")
    .eq("tenant_id", tenantId).eq("employee_id", employeeId).maybeSingle();
  if (error || !row) return false;
  const paths = [row.storage_path, row.thumb_path].filter((p): p is string => ownPath(p, tenantId, employeeId));
  if (paths.length > 0) {
    const { error: rmErr } = await admin.storage.from(PHOTO_BUCKET).remove(paths);
    if (rmErr) console.error("profile photo: file delete failed:", rmErr.message);
  }
  await admin.from("wfm_employee_photos").delete().eq("tenant_id", tenantId).eq("employee_id", employeeId);
  return true;
}

/**
 * PNG thumbnails for the timesheet workbook (exceljs embeds PNG/JPEG, not WebP), read from each employee's own folder.
 * Only people with a photo cost a read; at most `concurrency` at once, each given up after `timeoutMs`, so a hundred
 * employees cannot stall "Download all". Any failure, or a missing table, just leaves that person out.
 */
export async function timesheetPhotos(
  admin: SupabaseClient, tenantId: string, employeeIds: string[],
  opts: { concurrency?: number; timeoutMs?: number } = {},
): Promise<Map<string, Buffer>> {
  const out = new Map<string, Buffer>();
  if (employeeIds.length === 0) return out;
  const { versions } = await readPhotoVersions(admin, tenantId, employeeIds).catch(() => ({ versions: new Map<string, number>() }));
  const queue = employeeIds.filter((id) => versions.has(id));
  if (queue.length === 0) return out;
  const { default: sharp } = await import("sharp");
  const timeoutMs = opts.timeoutMs ?? 4000;
  const one = async (id: string) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs); });
    try {
      const webp = await Promise.race([readProfilePhoto(admin, tenantId, id, "thumb"), timeout]);
      if (webp) out.set(id, await sharp(webp, { limitInputPixels: MAX_INPUT_PIXELS }).png().toBuffer());
    } catch {
      /* this person's sheet just has no photo */
    } finally {
      clearTimeout(timer);
    }
  };
  const workers = Array.from({ length: Math.min(opts.concurrency ?? 5, queue.length) }, async () => {
    for (let id = queue.shift(); id !== undefined; id = queue.shift()) await one(id);
  });
  await Promise.all(workers);
  return out;
}

/** The stored file for one size, read with the service role from the employee's own folder only. Null when none. */
export async function readProfilePhoto(
  admin: SupabaseClient, tenantId: string, employeeId: string, size: "thumb" | "full",
): Promise<Buffer | null> {
  const { data: row, error } = await admin
    .from("wfm_employee_photos").select("storage_path, thumb_path")
    .eq("tenant_id", tenantId).eq("employee_id", employeeId).maybeSingle();
  if (error || !row) return null;
  const path = size === "thumb" ? row.thumb_path : row.storage_path;
  if (!ownPath(path, tenantId, employeeId)) return null;
  const { data, error: dlErr } = await admin.storage.from(PHOTO_BUCKET).download(path);
  if (dlErr || !data) return null;
  return Buffer.from(await data.arrayBuffer());
}
