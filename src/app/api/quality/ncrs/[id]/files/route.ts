import { NextResponse, type NextRequest } from "next/server";
import { checkUploads, readQualityBody, removeFiles, storeFiles } from "@/lib/quality/filesServer";
import { loadNcr, ncrLabel } from "@/lib/quality/ncrServer";
import { isUuid } from "@/lib/quality/writes";
import { answer, failureResponse, loadFiles, log, notFoundResponse, openQualityRequest, refuse } from "@/lib/quality/server";
import { LIMITS } from "@/lib/quality/types";

// POST   /api/quality/ncrs/[id]/files   multipart `photos` (images and PDF), while the NCR is open.
// DELETE /api/quality/ncrs/[id]/files?file=

type Ctx = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, { params }: Ctx) {
  const gate = await openQualityRequest({ write: true });
  if (!gate.ok) return answer(gate);
  const req = gate.req;
  try {
    const found = await loadNcr(req, (await params).id);
    if (!found) return notFoundResponse();
    const { ncr, files } = found;
    if (ncr.status !== "open") return refuse("Files are added while the NCR is open", 409);
    const sent = await readQualityBody(request);
    if (!sent.files.length) return refuse("Choose a photo or a PDF");
    if (files.length + sent.files.length > LIMITS.files) return refuse(`An NCR holds at most ${LIMITS.files} files`);
    const checked = await checkUploads(sent.files);
    if (!checked.ok) return refuse(checked.error);
    const stored = await storeFiles(req.admin, { tenantId: req.tenantId, userId: req.userId, ownerType: "ncr", ownerId: ncr.id, kind: "photo" }, checked.items);
    if (!stored.ok) return refuse(stored.error, 500);
    await log(req, "quality_ncrs", ncr.id, ncrLabel(ncr), "update", [{ field: "Files added", from: null, to: stored.ids.length }]);
    return NextResponse.json({ files: await loadFiles(req.admin, req.tenantId, "ncr", ncr.id) }, { status: 201 });
  } catch (e) {
    return failureResponse(e);
  }
}

export async function DELETE(request: NextRequest, { params }: Ctx) {
  const gate = await openQualityRequest({ write: true });
  if (!gate.ok) return answer(gate);
  const req = gate.req;
  try {
    const found = await loadNcr(req, (await params).id);
    if (!found) return notFoundResponse();
    const { ncr } = found;
    if (ncr.status !== "open") return refuse("Files stay once the NCR is sent", 409);
    const fileId = request.nextUrl.searchParams.get("file");
    if (!isUuid(fileId) || !(await removeFiles(req.admin, req.tenantId, "ncr", ncr.id, fileId))) return notFoundResponse();
    await log(req, "quality_ncrs", ncr.id, ncrLabel(ncr), "update", [{ field: "File removed", from: 1, to: null }]);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return failureResponse(e);
  }
}
