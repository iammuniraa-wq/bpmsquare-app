import { createBrowserSupabase } from "@/lib/supabase-browser";
import { BID_BUCKET, BID_LIMITS, type BidFile, type FileStartInput } from "@/lib/tender/technical/types";
import { bidFetch } from "./api";

export const UPLOAD_CONCURRENCY = 3;

/** Why this file is not uploaded at all, or null. Checked before anything is sent. */
export function uploadProblem(file: { name: string; size: number }): string | null {
  if (file.size > BID_LIMITS.fileBytes) return "Larger than 50 MB";
  if (file.size === 0) return "The file is empty";
  return null;
}

/** Runs `worker` over `items`, at most `limit` at a time. A worker reports its own failure; one failure never stops the rest. */
export async function runPool<T>(items: readonly T[], limit: number, worker: (item: T, index: number) => Promise<void>): Promise<void> {
  let next = 0;
  const lane = async () => {
    while (next < items.length) {
      const i = next++;
      try { await worker(items[i], i); } catch { /* the worker records its own error */ }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
}

/** One file: ask for a signed upload, send the bytes straight to storage, then confirm. A failed send removes the half-made row. */
export async function uploadBidFile(opportunityId: string, file: File, input: Omit<FileStartInput, "name" | "size" | "mime">): Promise<{ ok: true; file: BidFile } | { ok: false; error: string }> {
  const problem = uploadProblem(file);
  if (problem) return { ok: false, error: problem };
  const body: FileStartInput = { name: file.name, size: file.size, mime: file.type || null, ...input };
  const start = await bidFetch<{ file: BidFile; upload: { path: string; token: string } }>(opportunityId, "/files", "POST", body);
  if (!start.ok) return { ok: false, error: start.error };
  const { path, token } = start.data.upload;
  const drop = () => bidFetch(opportunityId, `/files/${start.data.file.id}`, "DELETE");
  try {
    const { error } = await createBrowserSupabase().storage.from(BID_BUCKET).uploadToSignedUrl(path, token, file);
    if (error) { await drop(); return { ok: false, error: error.message || "The upload failed" }; }
  } catch {
    await drop();
    return { ok: false, error: "The upload failed" };
  }
  const done = await bidFetch<{ file: BidFile }>(opportunityId, `/files/${start.data.file.id}/complete`, "POST");
  return done.ok ? { ok: true, file: done.data.file } : { ok: false, error: done.error };
}
