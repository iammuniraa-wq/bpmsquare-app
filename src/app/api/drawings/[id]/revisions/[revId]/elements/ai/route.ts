import { NextResponse, type NextRequest } from "next/server";
import { createHash } from "node:crypto";
import { failResponse, jsonBody } from "@/lib/drawings/http";
import { openRevision } from "@/lib/drawings/open";
import { replaceElements } from "@/lib/drawings/writes";
import { cleanLoadedElements } from "@/lib/drawings/aiElements";
import { readElementsWithAi } from "@/lib/drawings/aiElementsServer";
import { pathBelongsTo } from "@/lib/drawings/files";
import { readStoredFile } from "@/lib/drawings/storage";

// POST multipart { files } -> READ: the model proposes the elements of the attached PDF, photo, Word or Excel table. Nothing is stored. The answer
//        carries every proposed row, the warnings (rows read with low confidence, values worked out from dimensions) and the files skipped.
// POST json { elements, file_name } -> LOAD: the rows the person confirmed replace the elements of this DRAFT revision, recorded with source "ai".
// POST json { use_stored: true } -> READ the file this revision already holds, so the person is not asked for it again.
// A reader of a model's output, so every number is checked again on the way in and on the way out (lib/drawings/aiElements.ts).
// Same gate as loading a schedule: edit rights on the drawing register, and only a draft revision takes elements.

type Ctx = { params: Promise<{ id: string; revId: string }> };

export async function POST(request: NextRequest, { params }: Ctx) {
  const { id, revId } = await params;
  const opened = await openRevision(id, revId, { write: true });
  if (!opened.ok) return failResponse(opened);
  if (opened.revision.status !== "draft") return NextResponse.json({ error: "Only a draft revision can take elements" }, { status: 409 });
  const { tenantId, userId } = opened.req;

  if ((request.headers.get("content-type") ?? "").includes("application/json")) {
    const body = await jsonBody(request);
    if (!body) return NextResponse.json({ error: "Invalid body" }, { status: 400 });
    if (body.use_stored === true) {
      const rev = opened.revision;
      if (!rev.file_path || !pathBelongsTo(rev.file_path, tenantId, id, rev.id)) return NextResponse.json({ error: "This revision has no stored file" }, { status: 404 });
      const stored = await readStoredFile(opened.req.admin, rev.file_path);
      if (!stored.ok) return NextResponse.json({ error: "The stored file could not be read just now. Try again" }, { status: 502 });
      const name = rev.file_name ?? "drawing";
      const read = await readElementsWithAi({ tenantId, userId }, [{ name, mime: rev.file_type ?? null, bytes: stored.bytes }]);
      if (!read.ok) return NextResponse.json({ error: read.error }, { status: read.status });
      const { result } = read;
      return NextResponse.json({ count: result.elements.length, elements: result.elements, warnings: result.warnings, notes: result.notes, low_confidence: result.low_confidence, dropped: result.dropped, skipped: read.skipped, file_name: name.slice(0, 200) });
    }
    const cleaned = cleanLoadedElements(body.elements);
    if (cleaned.error) return NextResponse.json({ error: cleaned.error }, { status: 422 });
    const fileName = typeof body.file_name === "string" && body.file_name.trim() ? body.file_name.trim().slice(0, 200) : "AI reading";
    const sha = createHash("sha256").update(JSON.stringify(cleaned.elements)).digest("hex");
    const done = await replaceElements(opened.req, opened.drawing, opened.revision, cleaned.elements, { source: "ai", file_name: fileName, sha256: sha });
    if (!done.ok) return failResponse(done);
    return NextResponse.json({ count: done.count, revision: done.revision }, { status: 201 });
  }

  const form = await request.formData().catch(() => null);
  if (!form) return NextResponse.json({ error: "Attach a file" }, { status: 400 });
  const files = form.getAll("files").filter((f): f is File => f instanceof File);
  const read = await readElementsWithAi({ tenantId, userId }, await Promise.all(files.map(async (f) => ({ name: f.name, mime: f.type || null, bytes: new Uint8Array(await f.arrayBuffer()) }))));
  if (!read.ok) return NextResponse.json({ error: read.error }, { status: read.status });
  const { result } = read;
  return NextResponse.json({
    count: result.elements.length, elements: result.elements, warnings: result.warnings, notes: result.notes, low_confidence: result.low_confidence, dropped: result.dropped, skipped: read.skipped,
    file_name: files.map((f) => f.name).join(", ").slice(0, 200),
  });
}
