import { NextResponse, type NextRequest } from "next/server";
import { evaluateCheck } from "@/lib/quality/evaluate";
import { checkLabel, loadCheck, makeSignoff, photoKeysOf } from "@/lib/quality/checksServer";
import { readQualityBody } from "@/lib/quality/filesServer";
import { answer, failureResponse, log, notFoundResponse, openQualityRequest, refuse, writeFailed } from "@/lib/quality/server";
import { OUTCOME_LABEL } from "@/lib/quality/words";

// POST /api/quality/checks/[id]/submit   { role_id?, name?, signature? }   a complete draft is judged, its pieces get their result, and the
//      submitter signs the first role. With one role or none the check is done at once.

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await openQualityRequest({ write: true });
  if (!gate.ok) return answer(gate);
  const req = gate.req;
  try {
    const found = await loadCheck(req, (await params).id);
    if (!found) return notFoundResponse();
    const { check, subjects, files } = found;
    if (check.status !== "draft") return refuse("The check is already submitted", 409);
    const result = evaluateCheck(check.definition, check.result ?? {}, subjects.map((s) => s.id), photoKeysOf(files), check.comment);
    if (!result.complete) return NextResponse.json({ error: "Some answers are missing", missing: result.missing }, { status: 422 });
    const signed = await makeSignoff(req, check, await readQualityBody(request));
    if (!signed.ok) return refuse(signed.error);
    const signoffs = signed.signoff ? [signed.signoff] : [];
    const done = signoffs.length >= (check.definition.signoffs?.length ?? 0);
    const now = new Date().toISOString();
    const { data, error } = await req.admin.from("quality_checks")
      .update({ status: done ? "done" : "in_review", outcome: result.outcome, signoffs, submitted_by: req.userId, submitted_at: now, done_at: done ? now : null, updated_at: now })
      .eq("id", check.id).eq("tenant_id", req.tenantId).eq("status", "draft").select("id").maybeSingle();
    if (error || !data) {
      await signed.undo();
      return error ? writeFailed(error, "check") : refuse("The check is already submitted", 409);
    }
    for (const outcome of ["pass", "fail"] as const) {
      const ids = subjects.filter((s) => result.perSubject[s.id] === outcome).map((s) => s.id);
      if (!ids.length) continue;
      const upd = await req.admin.from("quality_subjects").update({ outcome }).eq("tenant_id", req.tenantId).eq("owner_id", check.id).in("id", ids);
      if (upd.error) return writeFailed(upd.error, "piece results");
    }
    await log(req, "quality_checks", check.id, checkLabel(check), "update", [
      { field: "Submitted", from: "Draft", to: OUTCOME_LABEL[result.outcome] },
      ...(signed.signoff ? [{ field: "Signed", from: null, to: `${signed.signoff.label}: ${signed.signoff.name}` }] : []),
    ]);
    return NextResponse.json({ ok: true, outcome: result.outcome, status: done ? "done" : "in_review" });
  } catch (e) {
    return failureResponse(e);
  }
}
