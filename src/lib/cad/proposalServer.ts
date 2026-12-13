import "server-only";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getAuthUser } from "@/lib/supabase-server";
import { logChange } from "@/lib/changeLog";
import { getExtension } from "@/extensions/registry";
import { DRAWING_FILE_BUCKET, pathBelongsTo } from "@/lib/drawings/files";
import { readPdfText, buildLines } from "@/lib/drawings/pdfText";
import { loadRevisions, loadType, type DrawingCtx, type Failure } from "@/lib/drawings/server";
import { loadProposal, loadProposalsOf, needsProposalUpdate, saveProposal, type StoredProposal } from "@/lib/drawings/proposalStore";
import type { DrawingRow, RevisionRow } from "@/lib/drawings/types";
import { revLabelProblem } from "@/lib/drawings/rules";
import { loadExtraction, needsExtractionUpdate, persistExtraction } from "./extractionServer";
import { ownProduct, parseDrawingNumber, siblingNumbers, type ParsedNumber } from "./drawingNumbers";
import { revisionLocked } from "@/lib/drawings/foStateServer";
import { LOCK_REFUSAL } from "@/lib/drawings/foState";
import { buildProposal, CONVERSION_MAX_FACTOR, EDITABLE_SPEC, summaryOf, tickableKeys, tickProblem, type Edit, type ProductProposal, type SourceRef } from "./proposal";
import { readSheet } from "./sheetParse";
import { readDxf } from "./dxf";
import { readDxfSheet } from "./dxfSheet";
import { MAX_READ_BYTES } from "./limits";
import { mergeAiPage } from "./sheetAi";
import { readSheetWithAi } from "./sheetAiServer";
import { sheetCoverage, sheetItems } from "./sheetItems";
import { DXF_SHEET_READER_VERSION, SHEET_READER_ID, SHEET_READER_VERSION, type SheetRead } from "./sheetTypes";
import type { CadMappingConfig } from "./config";
import type { ExtractionView } from "./view";

// The server side of the Review view (docs/design/pcbs-cad-extraction.md section 5): read a revision's PDF sheet, find the other sheets of the same
// product, propose the product, keep what a person changed, and say what is still missing. Everything is tenant-scoped on the admin client; a file
// is only read from the folder of the tenant, drawing and revision it was loaded for. Nothing is sent to the ERP from here.

type Out<T> = ({ ok: true } & T) | ({ ok: false } & Failure);
const fail = (status: number, error: string, extra?: Record<string, unknown>): { ok: false } & Failure => ({ ok: false, status, error, ...(extra ? { extra } : {}) });

export const isPdfName = (name: string | null | undefined): boolean => /\.pdf$/i.test(name ?? "");
export const isDxfName = (name: string | null | undefined): boolean => /\.dxf$/i.test(name ?? "");
/** A file the sheet reader can work from: a PDF sheet (its text layer) or a DXF (its own text and tables). */
export const isSheetName = (name: string | null | undefined): boolean => isPdfName(name) || isDxfName(name);

const tooLargeMessage = (bytes: number): string => `The file is ${(bytes / 1024 / 1024).toFixed(1)} MB; files up to ${MAX_READ_BYTES / 1024 / 1024} MB are read here`;

/** The workspace's reading rules: its extension's starting set. Null when the workspace has none, which hides the whole Review view. */
export async function loadCadMapping(admin: SupabaseClient, tenantId: string): Promise<CadMappingConfig | null> {
  const { data } = await admin.from("tenants").select("slug").eq("id", tenantId).maybeSingle();
  const ext = await getExtension((data as { slug?: string | null } | null)?.slug ?? null);
  return ext.cadMappingDefaults?.() ?? null;
}

const refOf = (d: Pick<DrawingRow, "id" | "drawing_no">, r: Pick<RevisionRow, "id" | "rev_label">): SourceRef => ({ drawing_id: d.id, drawing_no: d.drawing_no, revision_id: r.id, rev_label: r.rev_label });

async function fileBytes(admin: SupabaseClient, rev: RevisionRow, tenantId: string, drawingId: string): Promise<Uint8Array | null> {
  if (!rev.file_path || !pathBelongsTo(rev.file_path, tenantId, drawingId, rev.id)) return null;
  const { data, error } = await admin.storage.from(DRAWING_FILE_BUCKET).download(rev.file_path);
  if (error || !data) return null;
  return new Uint8Array(await data.arrayBuffer());
}

type SheetOut = { read: SheetRead; extraction: ExtractionView | null; fromStore: boolean };

/** The reading of one revision's sheet: the stored one when the file has not changed, else a fresh one (text first; the model only on request or when there is no text). */
export async function readRevisionSheet(ctx: DrawingCtx, drawing: DrawingRow, rev: RevisionRow, opts: { ai?: boolean; force?: boolean }): Promise<Out<SheetOut>> {
  const { admin, tenantId } = ctx;
  const dxf = isDxfName(rev.file_name);
  if (!dxf && !isPdfName(rev.file_name)) return fail(422, "This revision's file is not a PDF or DXF sheet");
  if (dxf && opts.ai) return fail(422, "Read with AI works on a PDF sheet. A DXF is read from its own text");
  if (dxf && rev.file_size != null && Number(rev.file_size) > MAX_READ_BYTES) return fail(422, tooLargeMessage(Number(rev.file_size)));
  const version = dxf ? DXF_SHEET_READER_VERSION : SHEET_READER_VERSION;
  const existing = await loadExtraction(admin, tenantId, rev.id, SHEET_READER_ID);
  if (existing.kind === "pending") return { ok: false, ...needsExtractionUpdate() };
  const stored = existing.kind === "ok" ? (existing.extraction.header as { sheet?: SheetRead }).sheet : undefined;
  if (existing.kind === "ok" && stored && !opts.ai && !opts.force && existing.extraction.reader_version === version && rev.file_sha256 && existing.extraction.file_hash === rev.file_sha256) {
    return { ok: true, read: stored, extraction: existing.extraction, fromStore: true };
  }
  const bytes = await fileBytes(admin, rev, tenantId, drawing.id);
  if (!bytes) return fail(404, "The file is not available");
  const hash = createHash("sha256").update(bytes).digest("hex");
  if (rev.file_sha256 && rev.file_sha256 !== hash) return fail(409, "The stored file no longer matches the fingerprint taken at upload");
  if (existing.kind === "ok" && stored && !opts.ai && !opts.force && existing.extraction.reader_version === version && existing.extraction.file_hash === hash) {
    return { ok: true, read: stored, extraction: existing.extraction, fromStore: true };
  }

  let read: SheetRead;
  let warnings: string[] = [];
  if (dxf) {
    if (bytes.byteLength > MAX_READ_BYTES) return fail(422, tooLargeMessage(bytes.byteLength));
    const out = readDxf(bytes);
    if (!out.ok) return fail(422, out.message);
    read = readDxfSheet({ items: out.items, truncated: out.coverage.truncated });
    warnings = out.warnings;
  } else {
    const text = readPdfText(bytes);
    let pageText: string[] | null = null;
    if (text.ok) {
      read = readSheet(text.pages.map((p) => ({ n: p.n, items: p.items })));
      pageText = text.pages.map((p) => buildLines(p.items).map((l) => l.text).join("\n"));
    } else {
      if (!opts.ai) return fail(422, `${text.reason}. Use "Read with AI" to read this sheet with the model.`, { noText: true });
      read = { pages: [], misses: [text.reason], reader: "text" };
    }
    if (opts.ai) {
      const out = await readSheetWithAi({ tenantId, userId: ctx.userId }, { name: rev.file_name ?? "sheet.pdf", bytes }, read.misses, pageText);
      if (!out.ok) return fail(out.status, out.error);
      read = mergeAiPage(read, out.parsed.page);
      if (out.parsed.dropped > 0) read = { ...read, misses: [...read.misses, `${out.parsed.dropped} value${out.parsed.dropped === 1 ? "" : "s"} from the model had no quoted words and were dropped`] };
    }
    if (read.reader !== "text") warnings = ["Some values were read by the model; each keeps the words it quoted."];
  }
  const items = sheetItems(read);
  const done = await persistExtraction(ctx, drawing, rev, existing, {
    reader: SHEET_READER_ID, readerVersion: version, status: "read", kind: dxf ? "dxf" : "pdf", size: rev.file_size == null ? bytes.byteLength : Number(rev.file_size), hash, message: null,
    header: { sheet: read } as unknown as Record<string, unknown>, coverage: sheetCoverage(read, items), warnings, items,
    summary: `${items.length} values read from the ${dxf ? "DXF" : "sheet"}${opts.ai ? " (with the model)" : ""}`,
  });
  if (!done.ok) return done;
  return { ok: true, read, extraction: done.extraction, fromStore: false };
}

// ── The sibling drawings of a product ──────────────────────────────────────────────────────────────────────────────

async function siblingReads(ctx: DrawingCtx, drawing: DrawingRow, base: string, cfg: CadMappingConfig, opts: { ai?: boolean; force?: boolean }): Promise<Out<{ rebar: { ref: SourceRef; read: SheetRead } | null; sheets: SourceRef[] }>> {
  const nums = siblingNumbers(base, cfg.numbers);
  const { data } = await ctx.admin.from("drawings").select("id, drawing_no, project_id, opportunity_id, current_rev_id, archived_at, type_id, title, ref").eq("tenant_id", ctx.tenantId).in("drawing_no", [...nums.rebar, ...nums.sheets]).limit(60);
  const found = ((data ?? []) as unknown as DrawingRow[]).filter((d) => !d.archived_at && d.project_id === drawing.project_id && d.opportunity_id === drawing.opportunity_id);
  const sheets: SourceRef[] = [];
  let rebar: { ref: SourceRef; read: SheetRead } | null = null;
  for (const d of found.sort((a, b) => a.drawing_no.localeCompare(b.drawing_no))) {
    const { rows } = await loadRevisions(ctx.admin, ctx.tenantId, d.id);
    const pick = rows.find((r) => r.id === d.current_rev_id) ?? [...rows].sort((a, b) => b.rev_no - a.rev_no).find((r) => r.file_name);
    if (!pick) continue;
    const isRebar = nums.rebar.includes(d.drawing_no.toUpperCase());
    if (!isRebar) { sheets.push(refOf(d, pick)); continue; }
    if (!isSheetName(pick.file_name)) continue;
    const r = await readRevisionSheet(ctx, d, pick, { force: opts.force });
    if (!r.ok) return r;
    rebar = { ref: refOf(d, pick), read: r.read };
  }
  return { ok: true, rebar, sheets };
}

/**
 * A brand-new drawing (one revision, still a draft, never submitted) takes the revision its sheet's title block prints, instead of the register's
 * default "A". Anything else (a later revision, a label already used, a label the register refuses) is left as it is and the Revision check says so.
 * Mutates the proposal so its source and checks agree with the new label. Never throws.
 */
async function adoptTitleRevision(ctx: DrawingCtx, drawing: DrawingRow, rev: RevisionRow, proposal: ProductProposal): Promise<void> {
  try {
    const printed = proposal.title.rev?.value?.trim();
    if (!printed || rev.status !== "draft" || rev.submitted_at || rev.rev_label.toUpperCase() === printed.toUpperCase() || revLabelProblem(printed)) return;
    const { rows } = await loadRevisions(ctx.admin, ctx.tenantId, drawing.id);
    if (rows.length !== 1 || rows[0].id !== rev.id) return;
    const { error } = await ctx.admin.from("drawing_revisions").update({ rev_label: printed }).eq("id", rev.id).eq("drawing_id", drawing.id).eq("tenant_id", ctx.tenantId).eq("status", "draft");
    if (error) return;
    proposal.sources.main = { ...proposal.sources.main, rev_label: printed };
    proposal.checks = proposal.checks.filter((c) => c.id !== "revision");
    const a = await actor(ctx);
    await logChange(ctx.supabase, { tenantId: ctx.tenantId, objectType: "drawings", objectId: drawing.id, objectLabel: `${drawing.drawing_no} ${drawing.title}`.trim(), action: "update", actorId: a.id, actorEmail: a.email, changes: [{ field: "Revision label", from: rev.rev_label, to: printed }] });
  } catch { /* the register's label stays and the Revision check shows the difference */ }
}

/**
 * How this drawing is read. The number rules group a product's sheets (V2C-IPL-1001 main, ...R rebar, ...A extra sheet); they never stop a file
 * from being read. A number the rules do not know, or a rebar/extra sheet whose main drawing is not in the register (same project and tender, as
 * the sibling lookup), is read as a product of its own. `main` is the main drawing when this one is read as part of it. Tenant-scoped.
 */
export async function resolveProductNumber(ctx: Pick<DrawingCtx, "admin" | "tenantId">, drawing: DrawingRow, cfg: CadMappingConfig, typeName: string | null): Promise<{ parsed: ParsedNumber; main: Pick<DrawingRow, "id" | "drawing_no" | "ref"> | null }> {
  const parsed = parseDrawingNumber(drawing.drawing_no, cfg.numbers, typeName);
  if (!parsed) return { parsed: ownProduct(drawing.drawing_no, cfg.numbers, typeName), main: null };
  if (parsed.skip || parsed.role === "main") return { parsed, main: null };
  const { data } = await ctx.admin.from("drawings").select("id, drawing_no, ref, project_id, opportunity_id, archived_at").eq("tenant_id", ctx.tenantId).ilike("drawing_no", parsed.base).limit(10);
  const main = ((data ?? []) as unknown as DrawingRow[]).find((d) => !d.archived_at && d.id !== drawing.id && d.project_id === drawing.project_id && d.opportunity_id === drawing.opportunity_id && d.drawing_no.toUpperCase() === parsed.base.toUpperCase());
  return main ? { parsed, main } : { parsed: ownProduct(drawing.drawing_no, cfg.numbers, typeName), main: null };
}

/** Why a sheet is read with its main drawing and what to do about it, in one sentence the person can act on. */
export function partOfMessage(drawingNo: string, parsed: ParsedNumber, main: Pick<DrawingRow, "drawing_no" | "ref">): string {
  const what = parsed.role === "rebar" ? "the rebar drawing" : "an extra sheet";
  return `${drawingNo} is read as ${what} of ${main.drawing_no} (${main.ref}) because its number ends in "${parsed.suffix ?? ""}", so its lines show on ${main.drawing_no}. To read it on its own, change its number on the Details tab so it does not end in that letter.`;
}

// ── Propose ────────────────────────────────────────────────────────────────────────────────────────────────────────

async function actor(ctx: DrawingCtx): Promise<{ id: string; email: string | null }> {
  const u = await getAuthUser();
  return { id: u?.id ?? ctx.userId, email: u?.email ?? null };
}

async function logProposal(ctx: DrawingCtx, drawing: DrawingRow, changes: { field: string; from: unknown; to: unknown }[]): Promise<void> {
  const a = await actor(ctx);
  await logChange(ctx.supabase, { tenantId: ctx.tenantId, objectType: "drawings", objectId: drawing.id, objectLabel: `${drawing.drawing_no} ${drawing.title}`.trim(), action: "update", actorId: a.id, actorEmail: a.email, changes });
}

export type ProposeResult = { proposal: ProductProposal; stored: StoredProposal | null };

/** Reads the sheets of one product (this drawing, its rebar drawing) and stores the proposal on this revision. A draft only; the edits a person made are kept. */
export async function proposeProduct(ctx: DrawingCtx, drawing: DrawingRow, rev: RevisionRow, cfg: CadMappingConfig, opts: { ai?: boolean; force?: boolean }): Promise<Out<{ proposal: ProductProposal; id: string }>> {
  if (rev.status !== "draft") return fail(409, "Only a draft revision can take a proposal. Open the draft revision of this drawing");
  if (await revisionLocked(ctx.admin, ctx.tenantId, rev.id)) return fail(409, LOCK_REFUSAL);
  const type = await loadType(ctx.admin, ctx.tenantId, drawing.type_id);
  const { parsed, main: partOf } = await resolveProductNumber(ctx, drawing, cfg, type?.name ?? null);
  if (parsed.skip) return fail(422, `${parsed.skip}. If this drawing is a product, change its type on the Details tab and extract again.`);
  if (partOf) return fail(422, partOfMessage(drawing.drawing_no, parsed, partOf));

  const prior = await loadProposal(ctx.admin, ctx.tenantId, rev.id);
  if (prior.kind === "pending") return { ok: false, ...needsProposalUpdate() };

  const main = await readRevisionSheet(ctx, drawing, rev, { ai: opts.ai, force: opts.force });
  if (!main.ok) return main;
  const sib = await siblingReads(ctx, drawing, parsed.base, cfg, { ai: opts.ai, force: opts.force });
  if (!sib.ok) return sib;

  const old = prior.kind === "ok" ? prior.stored.proposal : null;
  const proposal = buildProposal({
    cfg, base: parsed.base, typeCode: parsed.typeCode, main: { ref: refOf(drawing, rev), read: main.read }, sheets: sib.sheets, rebar: sib.rebar,
    edits: old?.edits ?? [], accepted: null, ticks: old?.ticks,
  });
  if (!proposal) return fail(422, main.read.file === "dxf" ? "No specification table was found among the texts of this DXF. Check that the sheet's text is in the file, or attach the PDF sheet." : "No specification table was found on the main sheet. Use \"Read with AI\" to read it with the model.", { noSpec: true });
  // Read alone and nothing found, but the sheet's own title block names it a rebar drawing or an extra sheet (a renamed file): say so, and
  // what to do, instead of an empty review.
  if (proposal.lines.length === 0 && !partOf) {
    const printed = proposal.title.dwg_no?.value?.trim();
    const own = printed ? parseDrawingNumber(printed, cfg.numbers, null) : null;
    if (printed && own && own.role !== "main") {
      const what = own.role === "rebar" ? "the rebar drawing" : "an extra sheet";
      return fail(422, `Nothing to propose: this file is ${what} of ${own.base} (its title block says ${printed}), which has no product table. Upload the main drawing ${own.base} to the same project, then change this drawing's number to ${printed} on the Details tab so the two are read together.`);
    }
  }
  await adoptTitleRevision(ctx, drawing, rev, proposal);
  const saved = await saveProposal(ctx, rev, proposal, prior.kind === "ok" ? prior.stored.id : null);
  if (!saved.ok) return saved;
  const s = summaryOf(proposal);
  await logProposal(ctx, drawing, [{ field: `Proposed product ${proposal.base} (${rev.rev_label})`, from: old ? "proposal" : null, to: `${proposal.lines.length} lines, ${s.needs} need a code or a quantity` }]);
  return { ok: true, proposal, id: saved.id };
}

// ── Edit and accept ────────────────────────────────────────────────────────────────────────────────────────────────

const SKU_RE = /^[A-Za-z0-9][A-Za-z0-9._\- ]{0,39}$/;
const MAX_QTY = 1_000_000;

export type EditBody = { path?: unknown; value?: unknown; accept?: unknown; tick?: unknown; tickAll?: unknown; addLine?: unknown };

/** One change by a person, or the acceptance of the product. The proposal is rebuilt from the stored readings, so nothing is downloaded and the change is logged. */
export async function editProposal(ctx: DrawingCtx, drawing: DrawingRow, rev: RevisionRow, cfg: CadMappingConfig, body: EditBody): Promise<Out<{ proposal: ProductProposal }>> {
  if (rev.status !== "draft") return fail(409, "Only a draft revision can be changed");
  if (await revisionLocked(ctx.admin, ctx.tenantId, rev.id)) return fail(409, LOCK_REFUSAL);
  const prior = await loadProposal(ctx.admin, ctx.tenantId, rev.id);
  if (prior.kind === "pending") return { ok: false, ...needsProposalUpdate() };
  if (prior.kind !== "ok") return fail(404, "There is no proposal on this revision yet. Read it first");
  const old = prior.stored.proposal;
  const a = await actor(ctx);
  const at = new Date().toISOString();

  let edits = old.edits;
  let accepted = old.accepted;
  let ticks = old.ticks ?? [];
  let logged: { field: string; from: unknown; to: unknown };

  if (typeof body.tickAll === "boolean") {
    ticks = body.tickAll ? tickableKeys(old) : [];
    logged = { field: `Proposal ${old.base}: ticks`, from: `${(old.ticks ?? []).length} ticked`, to: `${ticks.length} ticked` };
  } else if (body.tick && typeof body.tick === "object") {
    const t = body.tick as { path?: unknown; on?: unknown };
    const key = typeof t.path === "string" ? t.path : "";
    if (typeof t.on !== "boolean") return fail(422, "Say whether to tick or untick");
    if (t.on) {
      const why = tickProblem(old, key);
      if (why) return fail(422, why);
      ticks = ticks.includes(key) ? ticks : [...ticks, key];
    } else ticks = ticks.filter((k) => k !== key);
    logged = { field: `Proposal ${old.base}: ${key}`, from: t.on ? "not ticked" : "ticked", to: t.on ? "ticked" : "not ticked" };
  } else if (body.addLine && typeof body.addLine === "object") {
    const a0 = body.addLine as { sku?: unknown; label?: unknown; qty?: unknown; unit?: unknown };
    const sku = typeof a0.sku === "string" ? a0.sku.trim() : "";
    if (sku && !SKU_RE.test(sku)) return fail(422, "An item code uses letters, digits and . _ - only");
    const qty = typeof a0.qty === "number" ? a0.qty : Number.NaN;
    if (!Number.isFinite(qty) || qty <= 0 || qty > MAX_QTY) return fail(422, "Enter a quantity above zero");
    let label = typeof a0.label === "string" ? a0.label.trim().slice(0, 120) : "";
    let unit = typeof a0.unit === "string" ? a0.unit.trim().slice(0, 12) : "";
    if (sku) {
      const { data: item } = await ctx.admin.from("products").select("sku, name, uom").eq("tenant_id", ctx.tenantId).eq("sku", sku).maybeSingle();
      const row = item as { sku: string; name: string | null; uom: string | null } | null;
      if (!row) return fail(422, "That item code is not in your items");
      label ||= row.name ?? row.sku;
      unit ||= row.uom ?? "";
    }
    if (!label) return fail(422, "Give the line a description or an item code");
    const id = `m${Math.random().toString(36).slice(2, 8)}`;
    const path = `manual.${id}`;
    const value = JSON.stringify({ label, sku: sku || null, qty, unit: unit || "pc" });
    edits = [...old.edits, { path, value, by: a.id, at } satisfies Edit];
    logged = { field: `Proposal ${old.base}: line added`, from: "none", to: `${label}${sku ? ` (${sku})` : ""} x ${qty}` };
  } else if (typeof body.accept === "boolean") {
    accepted = body.accept ? { by: a.id, at } : null;
    logged = { field: `Proposal ${old.base}`, from: old.accepted ? "accepted" : "not accepted", to: body.accept ? "accepted" : "not accepted" };
  } else {
    const path = typeof body.path === "string" ? body.path : "";
    const m = /^(spec|line|conv)\.([A-Za-z0-9_-]{1,40})(?:\.(sku|qty|factor))?$/.exec(path);
    if (!m) return fail(422, "That value cannot be changed here");
    let value: number | string | null;
    let before: unknown;
    if (m[1] === "conv") {
      const conv = old.conversions?.find((c) => c.id === m[2]);
      if (!conv || m[3] !== "factor") return fail(404, "That conversion is not on this product");
      const n = typeof body.value === "number" ? body.value : Number.NaN;
      if (!Number.isFinite(n) || n <= 0 || n > CONVERSION_MAX_FACTOR) return fail(422, "Enter a number above zero");
      value = n; before = conv.factor;
    } else if (m[1] === "spec") {
      const f = m[2] as (typeof EDITABLE_SPEC)[number];
      if (m[3] || !EDITABLE_SPEC.includes(f)) return fail(422, "That value cannot be changed here");
      const n = typeof body.value === "number" ? body.value : Number.NaN;
      if (!Number.isFinite(n) || n <= 0 || n > MAX_QTY) return fail(422, "Enter a number above zero");
      value = f === "required_qty" ? Math.round(n) : n;
      before = old.spec[f]?.value ?? null;
    } else {
      const line = old.lines.find((l) => l.id === m[2]);
      if (!line || !m[3]) return fail(404, "That line is not on this product");
      if (m[3] === "sku") {
        const sku = typeof body.value === "string" ? body.value.trim() : "";
        if (sku && !SKU_RE.test(sku)) return fail(422, "An item code uses letters, digits and . _ - only");
        value = sku || null; before = line.sku;
      } else {
        const n = typeof body.value === "number" ? body.value : Number.NaN;
        if (!Number.isFinite(n) || n <= 0 || n > MAX_QTY) return fail(422, "Enter a number above zero");
        value = n; before = line.qty;
      }
    }
    edits = [...old.edits.filter((e) => e.path !== path), { path, value, by: a.id, at } satisfies Edit];
    const via = m[1] === "conv" ? false : m[1] === "line" ? old.lines.find((l) => l.id === m[2])?.origin === "ai" : old.spec[m[2] as keyof typeof old.spec]?.evidence.origin === "ai";
    logged = { field: `Proposal ${old.base}: ${path}`, from: `${before ?? "empty"}${via ? " (via AI)" : ""}`, to: value ?? "cleared" };
  }

  const main = await readRevisionSheet(ctx, drawing, rev, {});
  if (!main.ok) return main;
  const sib = await siblingReads(ctx, drawing, old.base, cfg, {});
  if (!sib.ok) return sib;
  const proposal = buildProposal({ cfg, base: old.base, typeCode: old.type, main: { ref: old.sources.main, read: main.read }, sheets: sib.sheets, rebar: sib.rebar, edits, accepted, ticks });
  if (!proposal) return fail(422, "The sheet no longer has a specification table. Read it again");
  const saved = await saveProposal(ctx, rev, proposal, prior.stored.id);
  if (!saved.ok) return saved;
  await logProposal(ctx, drawing, [logged]);
  return { ok: true, proposal };
}

// ── The products of one project or tender ──────────────────────────────────────────────────────────────────────────

export type ProductRow = { drawing_id: string; revision_id: string; drawing_no: string; title: string; proposal: ProductProposal; summary: ReturnType<typeof summaryOf> };

/** The proposed products of the drawings filed under the same project or tender as this drawing (this one included). */
export async function listProducts(ctx: DrawingCtx, drawing: DrawingRow): Promise<ProductRow[]> {
  let q = ctx.admin.from("drawings").select("id, drawing_no, title, current_rev_id, project_id, opportunity_id, archived_at").eq("tenant_id", ctx.tenantId).is("archived_at", null);
  if (drawing.project_id) q = q.eq("project_id", drawing.project_id);
  else if (drawing.opportunity_id) q = q.eq("opportunity_id", drawing.opportunity_id);
  else q = q.eq("id", drawing.id);
  const { data } = await q.order("drawing_no", { ascending: true }).limit(300);
  const drawings = (data ?? []) as unknown as Pick<DrawingRow, "id" | "drawing_no" | "title" | "current_rev_id">[];
  const stored = await loadProposalsOf(ctx.admin, ctx.tenantId, drawings.map((d) => d.id));
  const out: ProductRow[] = [];
  for (const d of drawings) {
    const mine = stored.filter((s) => s.drawing_id === d.id);
    const pick = mine.find((s) => s.revision_id === d.current_rev_id) ?? mine[mine.length - 1];
    if (pick) out.push({ drawing_id: d.id, revision_id: pick.revision_id, drawing_no: d.drawing_no, title: d.title, proposal: pick.proposal, summary: summaryOf(pick.proposal) });
  }
  return out;
}
