import { NextResponse, type NextRequest } from "next/server";
import { diffForLog } from "@/lib/changeLog";
import { evaluateCheck } from "@/lib/quality/evaluate";
import { checkLabel, loadCheck, namesFor, photoKeysOf } from "@/lib/quality/checksServer";
import { removeFiles } from "@/lib/quality/filesServer";
import { parseCheckPatch, sanitizeResult } from "@/lib/quality/writes";
import { answer, CHECK_COLS, failureResponse, loadQualitySettings, log, notFoundResponse, openQualityRequest, readFailed, refuse, signerNames, writeFailed } from "@/lib/quality/server";

// GET    /api/quality/checks/[id]   the check, its pieces and files, what it comes to now, and what is linked to it.
// PATCH  /api/quality/checks/[id]   draft: { result?, comment?, check_date?, place_label?, bay_label?, source_ref?, project_label?,
//        custom_data? }. After Submit only custom_data (the workspace's own fields) is taken.
// DELETE /api/quality/checks/[id]   drafts only, with their pieces and files.

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_request: NextRequest, { params }: Ctx) {
  const gate = await openQualityRequest();
  if (!gate.ok) return answer(gate);
  const req = gate.req;
  const { admin, tenantId } = req;
  try {
    const found = await loadCheck(req, (await params).id);
    if (!found) return notFoundResponse();
    const { check, subjects, files } = found;
    const [ncrs, rechecks, samples, source, settings, names] = await Promise.all([
      admin.from("quality_ncrs").select("id, ref, status, title").eq("tenant_id", tenantId).eq("check_id", check.id).order("created_at"),
      admin.from("quality_checks").select("id, ref, status, outcome").eq("tenant_id", tenantId).eq("recheck_of", check.id).order("created_at"),
      admin.from("quality_test_samples").select("id, ref, status").eq("tenant_id", tenantId).eq("check_id", check.id).order("created_at"),
      check.recheck_of ? admin.from("quality_checks").select("id, ref").eq("tenant_id", tenantId).eq("id", check.recheck_of).maybeSingle() : Promise.resolve({ data: null }),
      loadQualitySettings(admin, tenantId),
      namesFor(req, [check.created_by, check.submitted_by]),
    ]);
    const evaluation = evaluateCheck(check.definition, check.result ?? {}, subjects.map((s) => s.id), photoKeysOf(files), check.comment);
    const signers = await signerNames(req, check.signoffs, (s) => (s.external ? null : s.user_id), (s) => s.name);
    return NextResponse.json({
      check: { ...check, signoffs: check.signoffs.map((s, i) => ({ ...s, name: signers[i] ?? s.name })) }, subjects, files, evaluation,
      linked: { ncrs: ncrs.data ?? [], rechecks: rechecks.data ?? [], samples: samples.data ?? [], recheck_of: source.data ?? null },
      names: Object.fromEntries(names), rfiCodes: settings.settings.rfiCodes,
      canEdit: req.canEdit, userId: req.userId, isAdmin: req.role === "admin",
    });
  } catch (e) {
    return failureResponse(e);
  }
}

export async function PATCH(request: NextRequest, { params }: Ctx) {
  const gate = await openQualityRequest({ write: true });
  if (!gate.ok) return answer(gate);
  const req = gate.req;
  const parsed = parseCheckPatch(await request.json().catch(() => null));
  if (!parsed.ok) return refuse(parsed.error);
  try {
    const found = await loadCheck(req, (await params).id);
    if (!found) return notFoundResponse();
    const { check, subjects } = found;
    const { result, ...fields } = parsed.value;
    const draft = check.status === "draft";
    if (!draft && (result !== undefined || Object.keys(fields).some((k) => k !== "custom_data"))) return refuse("A submitted check is not changed", 409);
    const patch: Record<string, unknown> = { ...fields };
    if (fields.custom_data) patch.custom_data = { ...(check.custom_data ?? {}), ...fields.custom_data };
    if (result !== undefined) patch.result = sanitizeResult(result, check.definition, subjects.map((s) => s.id));
    if (Object.keys(patch).length === 0) return NextResponse.json({ ok: true });
    patch.updated_at = new Date().toISOString();
    let write = req.admin.from("quality_checks").update(patch).eq("id", check.id).eq("tenant_id", req.tenantId);
    if (draft) write = write.eq("status", "draft");
    const { data, error } = await write.select(CHECK_COLS).maybeSingle();
    if (error) return writeFailed(error, "check");
    if (!data) return refuse("The check was submitted meanwhile. Reload it.", 409);
    // Answers are autosaved as they are typed; the history keeps the head fields, and Submit records the outcome.
    const changes = diffForLog("quality_checks", check as unknown as Record<string, unknown>, fields);
    if (changes.length) await log(req, "quality_checks", check.id, checkLabel(check), "update", changes);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return failureResponse(e);
  }
}

export async function DELETE(_request: NextRequest, { params }: Ctx) {
  const gate = await openQualityRequest({ write: true });
  if (!gate.ok) return answer(gate);
  const req = gate.req;
  try {
    const found = await loadCheck(req, (await params).id);
    if (!found) return notFoundResponse();
    const { check } = found;
    if (check.status !== "draft") return refuse("Only a draft is deleted. Cancel the check instead.", 409);
    await removeFiles(req.admin, req.tenantId, "check", check.id);
    const gone = await req.admin.from("quality_checks").delete().eq("id", check.id).eq("tenant_id", req.tenantId).eq("status", "draft").select("id");
    if (gone.error) readFailed(gone.error, "check");
    if (!gone.data?.length) return refuse("The check was submitted meanwhile. Reload it.", 409);
    await req.admin.from("quality_subjects").delete().eq("tenant_id", req.tenantId).eq("owner_type", "check").eq("owner_id", check.id);
    await log(req, "quality_checks", check.id, checkLabel(check), "delete");
    return NextResponse.json({ ok: true });
  } catch (e) {
    return failureResponse(e);
  }
}
