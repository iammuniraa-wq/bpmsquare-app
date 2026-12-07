import { NextResponse, type NextRequest } from "next/server";
import { failResponse } from "@/lib/drawings/http";
import { openRevision } from "@/lib/drawings/open";
import { loadDrawingBytes, loadExtraction } from "@/lib/cad/extractionServer";

// GET -> the drawable geometry of this revision's CAD file (a JSON file written by the read), for the Drawing view of the Extraction tab.
// Same gate as the extraction route: the revision is loaded for THIS workspace first (openRevision: tenant-scoped, 404 otherwise), the object
// is read from this revision's own folder under this workspace's folder, and it is streamed through here, never given out as a link. A
// workspace without the register, a revision of another workspace, a file that was never read, or an extraction that stored no drawing
// (a pending migration, a file with nothing to draw) all answer a plain 404 and read nothing.

type Ctx = { params: Promise<{ id: string; revId: string }> };

export async function GET(request: NextRequest, { params }: Ctx) {
  const { id, revId } = await params;
  const opened = await openRevision(id, revId);
  if (!opened.ok) return failResponse(opened);
  const { admin, tenantId } = opened.req;
  const loaded = await loadExtraction(admin, tenantId, opened.revision.id);
  if (loaded.kind !== "ok") return NextResponse.json({ error: "Not found" }, { status: 404 });
  const etag = `W/"${loaded.extraction.file_hash ?? "none"}-${loaded.extraction.reader_version}"`;
  if (request.headers.get("if-none-match") === etag && loaded.extraction.header.drawing) return new NextResponse(null, { status: 304, headers: { ETag: etag, "Cache-Control": "private, no-cache" } });
  const read = await loadDrawingBytes(admin, tenantId, opened.drawing.id, opened.revision.id, loaded.extraction);
  if (read.kind !== "ok") return NextResponse.json({ error: "Not found" }, { status: 404 });
  return new NextResponse(read.bytes as unknown as BodyInit, { status: 200, headers: { "Content-Type": "application/json", ETag: etag, "Cache-Control": "private, no-cache", "X-Content-Type-Options": "nosniff" } });
}
