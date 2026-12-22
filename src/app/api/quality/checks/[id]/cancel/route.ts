import { NextResponse, type NextRequest } from "next/server";
import { checkLabel, loadCheck } from "@/lib/quality/checksServer";
import { answer, failureResponse, log, notFoundResponse, openQualityRequest, refuse, writeFailed } from "@/lib/quality/server";

// POST /api/quality/checks/[id]/cancel   { reason }   a cancelled check counts for nothing. It is kept, with the reason.

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await openQualityRequest({ write: true });
  if (!gate.ok) return answer(gate);
  const req = gate.req;
  const body = await request.json().catch(() => null) as { reason?: unknown } | null;
  const reason = typeof body?.reason === "string" ? body.reason.trim().slice(0, 1000) : "";
  if (reason.length < 3) return refuse("Say why the check is cancelled");
  try {
    const found = await loadCheck(req, (await params).id);
    if (!found) return notFoundResponse();
    const { check } = found;
    if (check.status === "cancelled") return refuse("The check is already cancelled", 409);
    const now = new Date().toISOString();
    const { error } = await req.admin.from("quality_checks")
      .update({ status: "cancelled", cancel_reason: reason, cancelled_by: req.userId, cancelled_at: now, updated_at: now })
      .eq("id", check.id).eq("tenant_id", req.tenantId);
    if (error) return writeFailed(error, "cancellation");
    await log(req, "quality_checks", check.id, checkLabel(check), "update", [{ field: "Cancelled", from: check.status, to: reason }]);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return failureResponse(e);
  }
}
