import { NextResponse, type NextRequest } from "next/server";
import { loadSample } from "@/lib/quality/samplesServer";
import { areaMm2, densityKgM3, heightMm, sampleStatus, strengthMpa } from "@/lib/quality/strength";
import { parseResults } from "@/lib/quality/writes";
import { answer, failureResponse, log, notFoundResponse, openQualityRequest, refuse, writeFailed } from "@/lib/quality/server";

// PUT /api/quality/samples/[id]/results   { age_days, tested_on, specimens: [{ no, weight_g?, load_kn }] }   replaces the rows of that age.
//     Strength and density are calculated here, never taken from the request. Only while the sample is open.

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await openQualityRequest({ write: true });
  if (!gate.ok) return answer(gate);
  const req = gate.req;
  const body = await request.json().catch(() => null);
  try {
    const found = await loadSample(req, (await params).id);
    if (!found) return notFoundResponse();
    const { sample, results } = found;
    if (sample.status !== "open") return refuse("The results of this sample are closed", 409);
    const parsed = parseResults(body, sample);
    if (!parsed.ok) return refuse(parsed.error);
    const { age_days, tested_on, specimens } = parsed.value;
    const area = areaMm2(sample);
    const rows = specimens.map((s) => ({
      tenant_id: req.tenantId, sample_id: sample.id, age_days, specimen_no: s.no, tested_on, weight_g: s.weight_g, load_kn: s.load_kn,
      strength_mpa: strengthMpa(s.load_kn, area), density_kg_m3: s.weight_g === null ? null : densityKgM3(s.weight_g, area, heightMm(sample)), entered_by: req.userId,
    }));
    const removed = await req.admin.from("quality_test_results").delete().eq("tenant_id", req.tenantId).eq("sample_id", sample.id).eq("age_days", age_days);
    if (removed.error) return writeFailed(removed.error, "results");
    if (rows.length) {
      const { error } = await req.admin.from("quality_test_results").insert(rows);
      if (error) return writeFailed(error, "results");
    }
    const status = sampleStatus(sample, [...results.filter((r) => r.age_days !== age_days), ...rows]);
    const upd = await req.admin.from("quality_test_samples").update({ status, updated_at: new Date().toISOString() }).eq("id", sample.id).eq("tenant_id", req.tenantId);
    if (upd.error) return writeFailed(upd.error, "results");
    const list = (xs: { specimen_no: number; load_kn: number | null; strength_mpa: number | null }[]) =>
      xs.map((x) => `${x.specimen_no}: ${x.load_kn} kN, ${x.strength_mpa} MPa`).join("; ") || null;
    await log(req, "quality_test_samples", sample.id, sample.ref ?? sample.mix_ref, "update", [
      { field: `${age_days} day results`, from: list(results.filter((r) => r.age_days === age_days)), to: list(rows) },
      ...(status !== sample.status ? [{ field: "Status", from: sample.status, to: status }] : []),
    ]);
    return NextResponse.json({ ok: true, status });
  } catch (e) {
    return failureResponse(e);
  }
}
