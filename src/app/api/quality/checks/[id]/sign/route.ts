import { NextResponse, type NextRequest } from "next/server";
import { checkLabel, loadCheck, makeSignoff } from "@/lib/quality/checksServer";
import { readQualityBody } from "@/lib/quality/filesServer";
import { answer, failureResponse, log, notFoundResponse, openQualityRequest, refuse, writeFailed } from "@/lib/quality/server";

// POST /api/quality/checks/[id]/sign   { role_id, name?, signature? }   the next role signs; the last one finishes the check.

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await openQualityRequest({ write: true });
  if (!gate.ok) return answer(gate);
  const req = gate.req;
  try {
    const found = await loadCheck(req, (await params).id);
    if (!found) return notFoundResponse();
    const { check } = found;
    if (check.status !== "in_review") return refuse("This check is not waiting for a signature", 409);
    const signed = await makeSignoff(req, check, await readQualityBody(request));
    if (!signed.ok) return refuse(signed.error);
    if (!signed.signoff) return refuse("Every role has signed", 409);
    const signoffs = [...check.signoffs, signed.signoff];
    const done = check.definition.signoffs.every((r) => signoffs.some((s) => s.role_id === r.id));
    const now = new Date().toISOString();
    // updated_at guards two people signing at the same moment.
    const { data, error } = await req.admin.from("quality_checks")
      .update({ signoffs, status: done ? "done" : "in_review", done_at: done ? now : null, updated_at: now })
      .eq("id", check.id).eq("tenant_id", req.tenantId).eq("status", "in_review").eq("updated_at", check.updated_at).select("id").maybeSingle();
    if (error || !data) {
      await signed.undo();
      return error ? writeFailed(error, "signature") : refuse("The check changed meanwhile. Reload it.", 409);
    }
    await log(req, "quality_checks", check.id, checkLabel(check), "update", [
      { field: signed.asAdmin ? "Signed (admin signing a second role)" : "Signed", from: null, to: `${signed.signoff.label}: ${signed.signoff.name}` },
    ]);
    return NextResponse.json({ ok: true, status: done ? "done" : "in_review" });
  } catch (e) {
    return failureResponse(e);
  }
}
