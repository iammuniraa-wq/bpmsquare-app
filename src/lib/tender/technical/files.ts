import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { safeFileName } from "@/lib/inbox/rules";
import { isOwnStoragePath } from "@/lib/storagePath";
import type { TenderDealRequest } from "@/lib/tender/dealAccess";
import { logBidChange, PENDING_TECHNICAL } from "./gate";
import { bidExtOf, checkedMime, listedNote, servedInline } from "./filetypes";
import { parseFilePatch, parseFileStart } from "./parse";
import { FILE_COLUMNS, toFile } from "./rows";
import { clip, countRows, dbFail, deleteRow, fail, loadRow, onlyChanged, patchChanges, shortTitle, updateRow, type BidResult } from "./shared";
import { BID_BUCKET, BID_LIMITS, type BidFile } from "./types";

// The files of a technical bid: the client's documents and the answer files. The bytes live in a private bucket with no storage policy,
// so the only ways in and out are a signed upload URL and a 60 second signed link issued here, after the gate. The server picks the
// path; the size, the type and the hash are read from the stored object, never taken from the browser.

const STORED_COLUMNS = `${FILE_COLUMNS}, storage_path`;
type StoredFile = BidFile & { storage_path: string };

const pathOwned = (req: TenderDealRequest, path: string) => isOwnStoragePath(path, req.tenantId, req.opp.id);
const extOfPath = (path: string) => path.slice(path.lastIndexOf(".") + 1);
const view = (row: StoredFile): BidFile => {
  const { storage_path: _path, ...file } = row;
  return toFile(file);
};
const noBucket = (message: string | undefined) => /bucket not found/i.test(message ?? "");

async function requirementProblem(req: TenderDealRequest, requirementId: string | null | undefined) {
  if (!requirementId) return null;
  const found = await loadRow<{ id: string }>(req, "tender_requirements", "id", requirementId, "Requirement");
  return found.ok ? null : found;
}

/** Records the file as `uploading` and answers with where the browser may put its bytes. */
export async function startFile(req: TenderDealRequest, input: unknown): Promise<BidResult<{ file: BidFile; upload: { path: string; token: string } }>> {
  const parsed = parseFileStart(input);
  if (!parsed.ok) return fail(422, parsed.error);
  const value = parsed.value;
  const ext = bidExtOf(value.name);
  if (!ext) return fail(422, "That file type is not allowed. Send PDF, Word, Excel, PowerPoint, CSV, text, pictures or drawings (not a zip)");
  if (value.size > BID_LIMITS.fileBytes) return fail(422, "A file can be 50 MB at most");
  const held = await countRows(req, "tender_bid_files");
  if (!held.ok) return held;
  if (held.count >= BID_LIMITS.files) return fail(409, `A tender can hold ${BID_LIMITS.files} files`);
  const requirement = await requirementProblem(req, value.requirement_id);
  if (requirement) return requirement;

  const path = `${req.tenantId}/${req.opp.id}/${randomUUID()}.${ext}`;
  const { data, error } = await req.admin.from("tender_bid_files").insert({
    tenant_id: req.tenantId, opportunity_id: req.opp.id, kind: value.kind, name: safeFileName(value.name, ext), size_bytes: value.size,
    mime: value.mime ?? null, addendum_no: value.addendum_no ?? null, requirement_id: value.requirement_id ?? null,
    storage_path: path, state: "uploading", uploaded_by: req.userId,
  }).select(FILE_COLUMNS).single();
  if (error || !data) return dbFail(error);
  const file = toFile(data as unknown as BidFile);

  const signed = await req.admin.storage.from(BID_BUCKET).createSignedUploadUrl(path);
  if (signed.error || !signed.data) {
    await deleteRow(req, "tender_bid_files", file.id);
    return noBucket(signed.error?.message) ? fail(503, PENDING_TECHNICAL) : fail(500, "The upload could not be started");
  }
  return { ok: true, file, upload: { path, token: signed.data.token } };
}

async function discard(req: TenderDealRequest, row: StoredFile) {
  await req.admin.storage.from(BID_BUCKET).remove([row.storage_path]);
  await deleteRow(req, "tender_bid_files", row.id);
}

/** Checks what actually arrived and settles the file's state. Asking again for a settled file changes nothing. */
export async function completeFile(req: TenderDealRequest, id: string): Promise<BidResult<{ file: BidFile }>> {
  const found = await loadRow<StoredFile>(req, "tender_bid_files", STORED_COLUMNS, id, "File");
  if (!found.ok) return found;
  const row = found.row;
  if (row.state !== "uploading") return { ok: true, file: view(row) };
  if (!pathOwned(req, row.storage_path)) return fail(404, "File not found");

  const { data: blob, error } = await req.admin.storage.from(BID_BUCKET).download(row.storage_path);
  if (error || !blob) return fail(409, "The file has not arrived yet. Upload it again");
  if (blob.size > BID_LIMITS.fileBytes) {
    await discard(req, row);
    return fail(422, "A file can be 50 MB at most");
  }
  const bytes = Buffer.from(await blob.arrayBuffer());
  const ext = extOfPath(row.storage_path);
  const mime = checkedMime(bytes, ext);
  if (!mime) {
    await discard(req, row);
    return fail(422, `${row.name} is empty or is not the type its name says`);
  }
  // Every file is stored as what it is, whatever type the upload declared: a signed link serves the stored type, and the download
  // instruction is only a query parameter a holder of the link can remove.
  if (blob.type !== mime) {
    const again = await req.admin.storage.from(BID_BUCKET).upload(row.storage_path, bytes, { contentType: mime, upsert: true });
    if (again.error) return fail(500, "The file could not be stored");
  }

  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const same = await req.admin.from("tender_bid_files").select("name").eq("tenant_id", req.tenantId).eq("opportunity_id", req.opp.id).eq("sha256", sha256).neq("id", row.id).neq("state", "uploading").limit(1);
  if (same.error) return dbFail(same.error);
  const twin = (same.data as { name: string }[] | null)?.[0];
  const listed = listedNote(ext);
  const state = twin ? "duplicate" : listed ? "listed" : "not_read";
  const note = twin ? `Same content as ${twin.name}`.slice(0, 300) : listed;

  const now = new Date().toISOString();
  // The file exists from the moment it is complete: an answer file finished after the price check must be checked again.
  const done = await req.admin.from("tender_bid_files")
    .update({ size_bytes: bytes.length, mime, sha256, state, state_note: note, created_at: now, updated_at: now })
    .eq("id", row.id).eq("opportunity_id", req.opp.id).eq("tenant_id", req.tenantId).eq("state", "uploading").select(FILE_COLUMNS).maybeSingle();
  if (done.error) return dbFail(done.error);
  if (!done.data) {
    const settled = await loadRow<StoredFile>(req, "tender_bid_files", STORED_COLUMNS, id, "File");
    return settled.ok ? { ok: true, file: view(settled.row) } : settled;
  }
  const file = toFile(done.data as unknown as BidFile);
  await logBidChange(req, [{ field: file.kind === "answer" ? "answer file added" : "client document added", from: null, to: clip(file.name) }]);
  return { ok: true, file };
}

/** A 60 second link to one file of this deal. Anything but a PDF or a picture downloads, it is never shown by the browser. */
export async function fileLink(req: TenderDealRequest, id: string): Promise<BidResult<{ url: string }>> {
  const found = await loadRow<StoredFile>(req, "tender_bid_files", STORED_COLUMNS, id, "File");
  if (!found.ok) return found;
  const row = found.row;
  if (row.state === "uploading" || !pathOwned(req, row.storage_path)) return fail(404, "File not found");
  const { data, error } = await req.admin.storage.from(BID_BUCKET).createSignedUrl(row.storage_path, 60, servedInline(extOfPath(row.storage_path)) ? undefined : { download: row.name });
  return error || !data ? fail(404, "File not found") : { ok: true, url: data.signedUrl };
}

export async function updateFile(req: TenderDealRequest, id: string, input: unknown): Promise<BidResult<{ file: BidFile }>> {
  const parsed = parseFilePatch(input);
  if (!parsed.ok) return fail(422, parsed.error);
  const found = await loadRow<BidFile>(req, "tender_bid_files", FILE_COLUMNS, id, "File");
  if (!found.ok) return found;
  const before = toFile(found.row) as unknown as Record<string, unknown>;
  const patch = onlyChanged(before, parsed.value as Record<string, unknown>);
  if (Object.keys(patch).length === 0) return { ok: true, file: toFile(found.row) };
  const requirement = await requirementProblem(req, patch.requirement_id as string | null | undefined);
  if (requirement) return requirement;
  const saved = await updateRow<BidFile>(req, "tender_bid_files", FILE_COLUMNS, found.row.id, patch, "File");
  if (!saved.ok) return saved;
  await logBidChange(req, patchChanges(before, patch, { doc_type: "type", addendum_no: "addendum", requirement_id: "requirement" }, `file "${shortTitle(found.row.name)}"`));
  return { ok: true, file: toFile(saved.row) };
}

/** When the copy that was kept goes, the oldest of its duplicates takes its place, so the content can still be read. */
async function promoteTwin(req: TenderDealRequest, sha256: string) {
  const { data, error } = await req.admin.from("tender_bid_files").select(STORED_COLUMNS).eq("tenant_id", req.tenantId).eq("opportunity_id", req.opp.id).eq("sha256", sha256).order("created_at", { ascending: true }).limit(BID_LIMITS.files);
  if (error) return;
  const twins = (data ?? []) as unknown as StoredFile[];
  if (twins.length === 0 || twins.some((t) => t.state !== "duplicate")) return;
  const [first, ...rest] = twins;
  const note = listedNote(extOfPath(first.storage_path));
  await updateRow(req, "tender_bid_files", FILE_COLUMNS, first.id, { state: note ? "listed" : "not_read", state_note: note }, "File");
  for (const other of rest) await updateRow(req, "tender_bid_files", FILE_COLUMNS, other.id, { state_note: `Same content as ${first.name}`.slice(0, 300) }, "File");
}

/** Removes the stored object first, so a row never disappears while its bytes stay behind. */
export async function deleteFile(req: TenderDealRequest, id: string): Promise<BidResult> {
  const found = await loadRow<StoredFile & { sha256: string | null }>(req, "tender_bid_files", `${STORED_COLUMNS}, sha256`, id, "File");
  if (!found.ok) return found;
  const row = found.row;
  if (pathOwned(req, row.storage_path)) {
    const gone = await req.admin.storage.from(BID_BUCKET).remove([row.storage_path]);
    if (gone.error && !noBucket(gone.error.message)) return fail(500, "The file could not be removed");
  }
  const removed = await deleteRow(req, "tender_bid_files", row.id);
  if (!removed.ok) return removed;
  if (row.sha256 && row.state !== "duplicate") await promoteTwin(req, row.sha256);
  await logBidChange(req, [{ field: row.kind === "answer" ? "answer file removed" : "client document removed", from: clip(row.name), to: null }]);
  return { ok: true };
}
