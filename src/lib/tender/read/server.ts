import "server-only";
import { randomUUID } from "node:crypto";
import { createAdminSupabase, requireTenantUser } from "@/lib/supabase-server";
import { tenantHasFeature } from "@/lib/tenant";
import { classifyFile } from "@/lib/estimator/intakeFiles/kinds";
import { cleanName, convertFile, type AskBlock } from "@/lib/estimator/intakeFiles/convert";
import { countPdfPages, isEncryptedPdf, looksLikePdf } from "@/lib/estimator/intakeFiles/pdf";
import { aiConfigured, EstimatorAiError, meteredAsk } from "@/lib/estimator/aiServer";
import { buildReadPrompt, cleanProposal, READ_BUCKET, READ_LIMITS, READ_SCHEMA, READ_SURFACE, type ReadAnswer, type ReadFileReport, type ReadKind } from "./proposal";

// Reading a tender package (owner decision 2026-12-13). The browser opens a zip itself and sends each file straight to private storage
// through a signed upload URL (a package is often bigger than one request may carry), then asks for the read. The server takes the files
// back from storage, sends them to the model once, and DELETES them whatever happens: nothing is kept from a read, the person confirms
// what to create. Every path is checked to sit under this workspace's own read folder, so a read can never fetch another tenant's file.

export type ReadCtx = { tenantId: string; userId: string };
type Fail = { ok: false; status: number; error: string };

export async function readGuard(): Promise<{ ok: true; ctx: ReadCtx } | Fail> {
  let ctx;
  try { ctx = await requireTenantUser(); } catch (e) {
    const err = e as { status?: number; message?: string };
    return { ok: false, status: err.status ?? 401, error: err.message ?? "Sign in again" };
  }
  if (!(await tenantHasFeature(ctx.supabase, ctx.tenantId, "gcc_tender"))) return { ok: false, status: 404, error: "Not found" };
  if (!(await tenantHasFeature(ctx.supabase, ctx.tenantId, "pipeline"))) return { ok: false, status: 403, error: "Pipeline isn't enabled for your workspace" };
  return { ok: true, ctx: { tenantId: ctx.tenantId, userId: ctx.userId } };
}

const READ_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const folder = (tenantId: string, readId: string) => `${tenantId}/reads/${readId}/`;
/** A storage key: ASCII only (the name the person sees is kept separately). */
const storageName = (i: number, name: string) => `${String(i + 1).padStart(2, "0")}-${name.normalize("NFKD").replace(/[^A-Za-z0-9._-]+/g, "_").slice(-60) || "file"}`;

/** Step 1: one signed upload per file. Sizes and count are checked here and again on the read, since the browser can lie. */
export async function prepareRead(ctx: ReadCtx, raw: unknown): Promise<{ ok: true; read_id: string; targets: { path: string; token: string }[] } | Fail> {
  const files = Array.isArray(raw) ? raw : [];
  if (files.length === 0) return { ok: false, status: 400, error: "Add at least one file" };
  if (files.length > READ_LIMITS.maxFiles) return { ok: false, status: 422, error: `Up to ${READ_LIMITS.maxFiles} files can be read at once. Leave out the forms and keep the booklet, the BOQ and the drawings.` };
  let total = 0;
  for (const f of files) {
    const size = Number((f as { size?: unknown })?.size);
    if (!Number.isFinite(size) || size <= 0) return { ok: false, status: 400, error: "A file is empty" };
    total += size;
  }
  if (total > READ_LIMITS.maxTotalBytes) return { ok: false, status: 422, error: `The files come to ${(total / 1048576).toFixed(1)} MB; up to ${READ_LIMITS.maxTotalBytes / 1048576} MB can be read at once. Leave out the larger forms or photos.` };
  const readId = randomUUID();
  const store = createAdminSupabase().storage.from(READ_BUCKET);
  const targets: { path: string; token: string }[] = [];
  for (let i = 0; i < files.length; i++) {
    const name = String((files[i] as { name?: unknown })?.name ?? "file");
    const path = folder(ctx.tenantId, readId) + storageName(i, name);
    const { data, error } = await store.createSignedUploadUrl(path);
    if (error || !data) return { ok: false, status: 500, error: "Could not prepare the upload. If this keeps happening the Bill of quantities database update (0223) may be missing." };
    targets.push({ path, token: data.token });
  }
  return { ok: true, read_id: readId, targets };
}

async function removeFolder(tenantId: string, readId: string): Promise<void> {
  const store = createAdminSupabase().storage.from(READ_BUCKET);
  const dir = folder(tenantId, readId).replace(/\/$/, "");
  const { data } = await store.list(dir, { limit: 100 });
  const paths = (data ?? []).map((o) => `${dir}/${o.name}`);
  if (paths.length) await store.remove(paths);
}

function readPdf(name: string, bytes: Uint8Array): { ok: true; pages: number; blocks: AskBlock[] } | { ok: false; note: string } {
  if (!looksLikePdf(bytes)) return { ok: false, note: "This is not a readable PDF." };
  if (isEncryptedPdf(bytes)) return { ok: false, note: "The PDF is password protected." };
  const pages = countPdfPages(bytes);
  if (pages > READ_LIMITS.maxPdfPages) return { ok: false, note: `The PDF has ${pages} pages (limit ${READ_LIMITS.maxPdfPages}). Send the pages that matter.` };
  return {
    ok: true, pages,
    blocks: [
      { type: "text", text: `File "${name}" (PDF${pages ? `, ${pages} page${pages === 1 ? "" : "s"}` : ""}) follows as a document. Page numbers start at 1.` },
      { type: "document", source: { type: "base64", media_type: "application/pdf", data: Buffer.from(bytes).toString("base64") }, title: name },
    ],
  };
}

/** Step 2: read the uploaded files with AI and return a proposal. Nothing is saved; the uploads are removed before this returns. */
export async function runRead(ctx: ReadCtx, body: Record<string, unknown>): Promise<({ ok: true } & ReadAnswer) | Fail> {
  const readId = typeof body.read_id === "string" ? body.read_id : "";
  if (!READ_ID.test(readId)) return { ok: false, status: 400, error: "read_id is missing" };
  const list = Array.isArray(body.files) ? body.files.slice(0, READ_LIMITS.maxFiles) : [];
  const dir = folder(ctx.tenantId, readId);
  try {
    if (!aiConfigured()) return { ok: false, status: 503, error: "AI is not set up for this workspace. Ask your administrator to add the AI key, or enter the tender by hand." };
    const store = createAdminSupabase().storage.from(READ_BUCKET);
    const reports: ReadFileReport[] = [];
    const blocks: AskBlock[] = [];
    const used = new Set<string>();
    let totalBytes = 0;
    let totalPages = 0;
    for (const f of list) {
      const path = typeof (f as { path?: unknown })?.path === "string" ? (f as { path: string }).path : "";
      if (!path.startsWith(dir) || path.includes("..") || path.slice(dir.length).includes("/")) return { ok: false, status: 400, error: "A file does not belong to this read" };
      let name = cleanName(String((f as { name?: unknown })?.name ?? "file"));
      for (let n = 2; used.has(name); n++) name = `${cleanName(String((f as { name?: unknown }).name)).slice(0, 74)} (${n})`;
      used.add(name);
      const kind = classifyFile(name, null);
      const id = `f${reports.length + 1}`;
      const skip = (note: string, k: ReadKind | null = null) => reports.push({ id, name, kind: k, pages: null, status: "skipped", note });
      if (kind === "dxf" || kind === "other") { skip(kind === "dxf" ? "DXF drawings are read on the Drawings tab." : "Only PDF, Word, Excel, PNG and JPG files are read."); continue; }
      const { data: blob, error } = await store.download(path);
      if (error || !blob) { skip("The file did not arrive. Add it again.", kind); continue; }
      const bytes = new Uint8Array(await blob.arrayBuffer());
      if (totalBytes + bytes.byteLength > READ_LIMITS.maxTotalBytes) { skip(`Left out: the files read so far already come to ${READ_LIMITS.maxTotalBytes / 1048576} MB.`, kind); continue; }
      if (kind === "pdf") {
        const pdf = readPdf(name, bytes);
        if (!pdf.ok) { skip(pdf.note, "pdf"); continue; }
        if (totalPages + pdf.pages > READ_LIMITS.maxPdfPages) { skip(`Left out: over ${READ_LIMITS.maxPdfPages} PDF pages in all. Read it on its own.`, "pdf"); continue; }
        totalPages += pdf.pages;
        totalBytes += bytes.byteLength;
        blocks.push(...pdf.blocks);
        reports.push({ id, name, kind, pages: pdf.pages || null, status: "read", note: null });
        continue;
      }
      const conv = await convertFile(name, kind, bytes);
      if (!conv.ok) { skip(conv.note, kind); continue; }
      totalBytes += bytes.byteLength;
      blocks.push(...conv.file.blocks);
      reports.push({ id, name, kind, pages: null, status: "read", note: null });
    }
    const readNames = reports.filter((r) => r.status === "read").map((r) => r.name);
    if (readNames.length === 0) return { ok: false, status: 422, error: `None of the files could be read: ${reports.map((r) => `${r.name}: ${r.note}`).join(" ")}`.slice(0, 600) };

    const ask = meteredAsk({ tenantId: ctx.tenantId, userId: ctx.userId }, READ_SURFACE, 32000);
    let raw: unknown;
    try {
      raw = await ask(buildReadPrompt(readNames), READ_SCHEMA, blocks, { stream: true });
    } catch (e) {
      if (e instanceof EstimatorAiError) {
        const hint = e.status === 429 ? " Wait a minute and press Read again." : e.message.includes("too long") ? " Read the booklet and the BOQ on their own, without the forms." : " Press Read again. If it still fails, enter the tender by hand.";
        return { ok: false, status: e.status, error: `${e.message}${hint}` };
      }
      throw e;
    }
    return { ok: true, configured: true, files: reports, proposal: cleanProposal(raw, readNames) };
  } finally {
    await removeFolder(ctx.tenantId, readId).catch((e) => console.error("tender read cleanup failed:", e));
  }
}
