import { NextResponse, type NextRequest } from "next/server";
import { applyDecision, mayDecide, nextStep } from "@/lib/quality/ncr";
import { loadNcr, ncrLabel } from "@/lib/quality/ncrServer";
import { actorOf, answer, failureResponse, log, notFoundResponse, openQualityRequest, refuse, writeFailed } from "@/lib/quality/server";
import { NCR_LABEL } from "@/lib/quality/words";

// POST /api/quality/ncrs/[id]/decide   { decision: "approved" | "rejected", comment? }   the next step only, by a person named on it (or an admin
//      when it names nobody). A rejection needs a comment and reopens the NCR.

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await openQualityRequest({ write: true });
  if (!gate.ok) return answer(gate);
  const req = gate.req;
  const body = await request.json().catch(() => null) as { decision?: unknown; comment?: unknown } | null;
  const decision = body?.decision === "approved" || body?.decision === "rejected" ? body.decision : null;
  if (!decision) return refuse("Approve or reject", 400);
  const comment = typeof body?.comment === "string" ? body.comment.trim().slice(0, 2000) || null : null;
  if (decision === "rejected" && !comment) return refuse("Say why it is rejected");
  try {
    const found = await loadNcr(req, (await params).id);
    if (!found) return notFoundResponse();
    const { ncr } = found;
    const step = ncr.status === "in_approval" ? nextStep(ncr.approvals) : null;
    if (!step) return refuse("This NCR is not waiting for a decision", 409);
    if (!mayDecide(step, req.userId, req.role)) return refuse(`${step.label} is decided by someone else`, 403);
    const who = await actorOf(req);
    const now = new Date().toISOString();
    const next = applyDecision(ncr.approvals, step.step, decision, { userId: req.userId, name: who.name }, comment, now);
    const { data, error } = await req.admin.from("quality_ncrs")
      .update({ approvals: next.steps, status: next.status, closed_at: next.status === "closed" ? now : null, updated_at: now })
      .eq("id", ncr.id).eq("tenant_id", req.tenantId).eq("status", "in_approval").eq("updated_at", ncr.updated_at ?? "").select("id").maybeSingle();
    if (error) return writeFailed(error, "decision");
    if (!data) return refuse("The NCR changed meanwhile. Reload it.", 409);
    await log(req, "quality_ncrs", ncr.id, ncrLabel(ncr), "update", [
      { field: step.label, from: null, to: `${decision === "approved" ? "Approved" : "Rejected"}${comment ? `: ${comment}` : ""}` },
      ...(next.status !== "in_approval" ? [{ field: "Status", from: NCR_LABEL.in_approval, to: NCR_LABEL[next.status] }] : []),
    ]);
    return NextResponse.json({ ok: true, status: next.status });
  } catch (e) {
    return failureResponse(e);
  }
}
