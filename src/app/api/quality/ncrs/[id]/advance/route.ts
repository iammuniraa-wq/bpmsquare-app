import { NextResponse, type NextRequest } from "next/server";
import { canSendForApproval, startApprovals } from "@/lib/quality/ncr";
import { loadNcr, ncrLabel } from "@/lib/quality/ncrServer";
import { answer, failureResponse, loadQualitySettings, log, notFoundResponse, openQualityRequest, refuse, writeFailed } from "@/lib/quality/server";
import { NCR_LABEL } from "@/lib/quality/words";

// POST /api/quality/ncrs/[id]/advance   { to: "in_approval" | "cancelled", reason? }   the approval chain is taken from the settings now;
//      with no step the NCR closes on Send.

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await openQualityRequest({ write: true });
  if (!gate.ok) return answer(gate);
  const req = gate.req;
  const body = await request.json().catch(() => null) as { to?: unknown; reason?: unknown } | null;
  if (body?.to !== "in_approval" && body?.to !== "cancelled") return refuse("Unknown step", 400);
  try {
    const found = await loadNcr(req, (await params).id);
    if (!found) return notFoundResponse();
    const { ncr } = found;
    const now = new Date().toISOString();
    let patch: Record<string, unknown>;
    let note: string | null = null;
    if (body.to === "cancelled") {
      note = typeof body.reason === "string" ? body.reason.trim().slice(0, 1000) : "";
      if (note.length < 3) return refuse("Say why the NCR is cancelled");
      if (ncr.status === "closed" || ncr.status === "cancelled") return refuse(`The NCR is ${NCR_LABEL[ncr.status].toLowerCase()}`, 409);
      patch = { status: "cancelled", cancel_reason: note };
    } else {
      const blocked = canSendForApproval(ncr);
      if (blocked) return refuse(blocked, 409);
      const approvals = startApprovals((await loadQualitySettings(req.admin, req.tenantId)).settings.ncrChain);
      patch = approvals.length ? { status: "in_approval", approvals } : { status: "closed", approvals, closed_at: now };
    }
    const { data, error } = await req.admin.from("quality_ncrs").update({ ...patch, updated_at: now })
      .eq("id", ncr.id).eq("tenant_id", req.tenantId).eq("status", ncr.status).select("id").maybeSingle();
    if (error) return writeFailed(error, "NCR");
    if (!data) return refuse("The NCR changed meanwhile. Reload it.", 409);
    await log(req, "quality_ncrs", ncr.id, ncrLabel(ncr), "update", [
      { field: "Status", from: NCR_LABEL[ncr.status], to: NCR_LABEL[patch.status as keyof typeof NCR_LABEL] },
      ...(note ? [{ field: "Reason", from: null, to: note }] : []),
    ]);
    return NextResponse.json({ ok: true, status: patch.status });
  } catch (e) {
    return failureResponse(e);
  }
}
