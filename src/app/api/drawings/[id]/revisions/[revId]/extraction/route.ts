import { NextResponse, type NextRequest } from "next/server";
import { failResponse, jsonBody } from "@/lib/drawings/http";
import { openRevision } from "@/lib/drawings/open";
import { fileView, listByHandle, listItems, loadExtraction, runExtraction, searchCounts, searchPattern } from "@/lib/cad/extractionServer";
import { isPdfName, loadCadMapping } from "@/lib/cad/proposalServer";
import { SHEET_READER_ID } from "@/lib/cad/sheetTypes";
import type { ExtractionAnswer } from "@/lib/cad/view";

// GET  -> the extraction of this revision's CAD file: the headline (file, reader, coverage), the rows per group (counts, filtered by ?q=), and
//         with ?group= one page of that group's rows (?offset=, ?limit=), or with ?handle= every row read from that one entity. Reading it needs the drawing register and its workcenter, like every
//         drawings route; a workspace without them gets a plain 404.
// POST -> read the file now and store the result (replaces an earlier reading of a different file; the same file writes nothing). Editing
//         rights on the register are needed; the revision may be in any status because the extraction is derived data, not the revision.
// The revision and its stored file are loaded for THIS workspace first (openRevision: tenant-scoped, 404 otherwise); nothing is read or
// written for an id that is not the caller's. While migration 0268 is pending GET answers { available: false } and POST says so.

type Ctx = { params: Promise<{ id: string; revId: string }> };

export async function GET(request: NextRequest, { params }: Ctx) {
  const { id, revId } = await params;
  const opened = await openRevision(id, revId);
  if (!opened.ok) return failResponse(opened);
  const { admin, tenantId, canEdit } = opened.req;
  const pdf = isPdfName(opened.revision.file_name);
  const file = { ...fileView(opened.revision), ...(pdf ? { pdf: true } : {}) };
  const loaded = await loadExtraction(admin, tenantId, opened.revision.id, pdf ? SHEET_READER_ID : undefined);
  const sp = request.nextUrl.searchParams;
  const summary = !sp.get("handle") && !sp.get("group");
  const review = summary && !pdf && file.kind === "dxf" ? !!(await loadCadMapping(admin, tenantId)) : undefined;
  const base = { canRun: canEdit, file, ...(review === undefined ? {} : { review }) };
  if (loaded.kind === "pending") return NextResponse.json({ ...base, available: false, extraction: null } satisfies ExtractionAnswer);
  if (loaded.kind === "none") return NextResponse.json({ ...base, available: true, extraction: null } satisfies ExtractionAnswer);

  const handle = sp.get("handle");
  if (handle) {
    const items = await listByHandle(admin, tenantId, loaded.extraction.id, handle);
    return NextResponse.json({ ...base, available: true, extraction: loaded.extraction, items, total: items.length } satisfies ExtractionAnswer);
  }
  const group = sp.get("group");
  const q = sp.get("q");
  if (group) {
    const page = await listItems(admin, tenantId, loaded.extraction.id, { group, q, offset: Number(sp.get("offset") ?? 0) || 0, limit: Number(sp.get("limit") ?? 50) || 50 });
    return NextResponse.json({ ...base, available: true, extraction: loaded.extraction, items: page.items, total: page.total } satisfies ExtractionAnswer);
  }
  const counts = searchPattern(q) ? await searchCounts(admin, tenantId, loaded.extraction.id, q) : (loaded.extraction.coverage.groups as Record<string, number> | undefined) ?? {};
  return NextResponse.json({ ...base, available: true, extraction: loaded.extraction, counts } satisfies ExtractionAnswer);
}

export async function POST(request: NextRequest, { params }: Ctx) {
  const { id, revId } = await params;
  const opened = await openRevision(id, revId, { write: true });
  if (!opened.ok) return failResponse(opened);
  const body = (await jsonBody(request)) ?? {};
  const done = await runExtraction(opened.req, opened.drawing, opened.revision, { force: body.force === true });
  if (!done.ok) return failResponse(done);
  return NextResponse.json({ unchanged: done.unchanged, extraction: done.extraction }, { status: done.unchanged ? 200 : 201 });
}
