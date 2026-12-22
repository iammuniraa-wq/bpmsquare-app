import { NextResponse, type NextRequest } from "next/server";
import { checkLabel, loadCheck } from "@/lib/quality/checksServer";
import { checkUploads, readQualityBody, removeFiles, storeFiles } from "@/lib/quality/filesServer";
import { isUuid } from "@/lib/quality/writes";
import { answer, failureResponse, loadFiles, log, notFoundResponse, openQualityRequest, refuse } from "@/lib/quality/server";
import { LIMITS } from "@/lib/quality/types";

// POST   /api/quality/checks/[id]/files   multipart `photos`, payload { item_id?, subject_id?, row_no? }   drafts only, images only.
// DELETE /api/quality/checks/[id]/files?file=

type Ctx = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, { params }: Ctx) {
  const gate = await openQualityRequest({ write: true });
  if (!gate.ok) return answer(gate);
  const req = gate.req;
  try {
    const found = await loadCheck(req, (await params).id);
    if (!found) return notFoundResponse();
    const { check, subjects, files } = found;
    if (check.status !== "draft") return refuse("Photos are added while the check is a draft", 409);
    const sent = await readQualityBody(request);
    if (!sent.files.length) return refuse("Choose a photo");
    if (files.length + sent.files.length > LIMITS.files) return refuse(`A check holds at most ${LIMITS.files} photos`);
    const itemId = typeof sent.body.item_id === "string" && sent.body.item_id ? sent.body.item_id : null;
    if (itemId && !check.definition.sections.some((s) => s.items.some((i) => i.id === itemId))) return refuse("That item is not on this check");
    const subjectId = sent.body.subject_id ? String(sent.body.subject_id) : null;
    if (subjectId && !(isUuid(subjectId) && subjects.some((s) => s.id === subjectId))) return refuse("That piece is not on this check");
    const rowNo = sent.body.row_no === undefined || sent.body.row_no === null ? null : Number(sent.body.row_no);
    if (rowNo !== null && (!Number.isInteger(rowNo) || rowNo < 0 || rowNo >= LIMITS.rows)) return refuse("That row is not on this check");
    const checked = await checkUploads(sent.files, { imageOnly: true });
    if (!checked.ok) return refuse(checked.error);
    const stored = await storeFiles(req.admin, { tenantId: req.tenantId, userId: req.userId, ownerType: "check", ownerId: check.id, kind: "photo", item_id: itemId, subject_id: subjectId, row_no: rowNo }, checked.items);
    if (!stored.ok) return refuse(stored.error, 500);
    await log(req, "quality_checks", check.id, checkLabel(check), "update", [{ field: "Photos added", from: null, to: stored.ids.length }]);
    return NextResponse.json({ files: await loadFiles(req.admin, req.tenantId, "check", check.id) }, { status: 201 });
  } catch (e) {
    return failureResponse(e);
  }
}

export async function DELETE(request: NextRequest, { params }: Ctx) {
  const gate = await openQualityRequest({ write: true });
  if (!gate.ok) return answer(gate);
  const req = gate.req;
  try {
    const found = await loadCheck(req, (await params).id);
    if (!found) return notFoundResponse();
    const { check } = found;
    if (check.status !== "draft") return refuse("Photos of a submitted check stay", 409);
    const fileId = request.nextUrl.searchParams.get("file");
    if (!isUuid(fileId) || !(await removeFiles(req.admin, req.tenantId, "check", check.id, fileId))) return notFoundResponse();
    await log(req, "quality_checks", check.id, checkLabel(check), "update", [{ field: "Photo removed", from: 1, to: null }]);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return failureResponse(e);
  }
}
