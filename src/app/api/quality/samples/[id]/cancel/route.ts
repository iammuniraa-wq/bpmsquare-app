import { NextResponse, type NextRequest } from "next/server";
import { loadSample } from "@/lib/quality/samplesServer";
import { answer, failureResponse, log, notFoundResponse, openQualityRequest, refuse, writeFailed } from "@/lib/quality/server";

// POST /api/quality/samples/[id]/cancel   { reason }

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await openQualityRequest({ write: true });
  if (!gate.ok) return answer(gate);
  const req = gate.req;
  const body = await request.json().catch(() => null) as { reason?: unknown } | null;
  const reason = typeof body?.reason === "string" ? body.reason.trim().slice(0, 1000) : "";
  if (reason.length < 3) return refuse("Say why the sample is cancelled");
  try {
    const found = await loadSample(req, (await params).id);
    if (!found) return notFoundResponse();
    const { sample } = found;
    if (sample.status === "cancelled") return refuse("The sample is already cancelled", 409);
    const { error } = await req.admin.from("quality_test_samples").update({ status: "cancelled", cancel_reason: reason, updated_at: new Date().toISOString() })
      .eq("id", sample.id).eq("tenant_id", req.tenantId);
    if (error) return writeFailed(error, "cancellation");
    await log(req, "quality_test_samples", sample.id, sample.ref ?? sample.mix_ref, "update", [{ field: "Cancelled", from: sample.status, to: reason }]);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return failureResponse(e);
  }
}
