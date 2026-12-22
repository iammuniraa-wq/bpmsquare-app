import { NextResponse, type NextRequest } from "next/server";
import { diffForLog } from "@/lib/changeLog";
import { loadSample } from "@/lib/quality/samplesServer";
import { ageSummary } from "@/lib/quality/strength";
import { cfOnly, parseSampleCreate } from "@/lib/quality/writes";
import { answer, failureResponse, log, notFoundResponse, openQualityRequest, readFailed, refuse, writeFailed } from "@/lib/quality/server";

// GET   /api/quality/samples/[id]   the sample, its results by age, its pieces and the NCRs raised from it.
// PATCH /api/quality/samples/[id]   header fields, only while open and before the first result; the workspace's own fields at any time.

type Ctx = { params: Promise<{ id: string }> };
const HEAD = ["mix_ref", "cast_date", "required_mpa", "specimen", "diameter_mm", "height_mm", "side_mm", "ages", "specimens_per_age", "slump_mm", "concrete_temp_c", "air_temp_c", "project_label", "place_label", "shift", "note"] as const;

export async function GET(_request: NextRequest, { params }: Ctx) {
  const gate = await openQualityRequest();
  if (!gate.ok) return answer(gate);
  const { admin, tenantId, canEdit } = gate.req;
  try {
    const found = await loadSample(gate.req, (await params).id);
    if (!found) return notFoundResponse();
    const ncrs = await admin.from("quality_ncrs").select("id, ref, status").eq("tenant_id", tenantId).eq("sample_id", found.sample.id);
    if (ncrs.error) readFailed(ncrs.error, "NCRs");
    return NextResponse.json({ ...found, summary: ageSummary(found.sample, found.results), ncrs: ncrs.data ?? [], canEdit });
  } catch (e) {
    return failureResponse(e);
  }
}

export async function PATCH(request: NextRequest, { params }: Ctx) {
  const gate = await openQualityRequest({ write: true });
  if (!gate.ok) return answer(gate);
  const req = gate.req;
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return refuse("Invalid body", 400);
  try {
    const found = await loadSample(req, (await params).id);
    if (!found) return notFoundResponse();
    const { sample, results } = found;
    const patch: Record<string, unknown> = {};
    const asked = HEAD.filter((k) => k in body);
    if (asked.length) {
      if (sample.status !== "open" || results.length) return refuse("A sample with results is not changed", 409);
      const merged = parseSampleCreate({ ...sample, ...Object.fromEntries(asked.map((k) => [k, body[k]])), subjects: [] });
      if (!merged.ok) return refuse(merged.error);
      for (const k of HEAD) patch[k] = merged.value[k];
    }
    const custom = body.custom_data && typeof body.custom_data === "object" ? cfOnly(body.custom_data as Record<string, unknown>) : null;
    if (custom) patch.custom_data = { ...(sample.custom_data ?? {}), ...custom };
    if (!Object.keys(patch).length) return NextResponse.json({ ok: true });
    patch.updated_at = new Date().toISOString();
    const { error } = await req.admin.from("quality_test_samples").update(patch).eq("id", sample.id).eq("tenant_id", req.tenantId);
    if (error) return writeFailed(error, "test sample");
    const changes = diffForLog("quality_test_samples", sample as unknown as Record<string, unknown>, Object.fromEntries(asked.map((k) => [k, patch[k]])));
    if (changes.length) await log(req, "quality_test_samples", sample.id, sample.ref ?? sample.mix_ref, "update", changes);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return failureResponse(e);
  }
}
