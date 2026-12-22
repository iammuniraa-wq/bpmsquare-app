import { NextResponse, type NextRequest } from "next/server";
import { insertWithMasterRef } from "@/lib/masterRef";
import { ageSummary, sampleStatus } from "@/lib/quality/strength";
import { parseSampleCreate, today } from "@/lib/quality/writes";
import {
  answer, failureResponse, insertSubjects, loadOne, log, openQualityRequest, projectFor, readFailed, refuse, resolveSubjects, SAMPLE_COLS, writeFailed,
} from "@/lib/quality/server";
import type { QualityTestSample } from "@/lib/types";

// GET  /api/quality/samples?status=&mix=&due=1&page=   50 a page, newest cast first, each with the state of its test ages; the mixes of the workspace.
// POST /api/quality/samples   { mix_ref, cast_date, required_mpa, specimen?, ages?, specimens_per_age?, subjects?, check_id?, ... }

const PAGE = 50;
const clean = (s: string) => s.replace(/[,()*\\%]/g, " ").trim().slice(0, 80);
type ResultLite = { sample_id: string; age_days: number; specimen_no: number; strength_mpa: number };

export async function GET(request: NextRequest) {
  const gate = await openQualityRequest();
  if (!gate.ok) return answer(gate);
  const { admin, tenantId } = gate.req;
  const sp = request.nextUrl.searchParams;
  const page = Math.max(1, Number(sp.get("page")) || 1);
  const due = sp.get("due") === "1";
  try {
    let q = admin.from("quality_test_samples").select(SAMPLE_COLS, { count: "exact" }).eq("tenant_id", tenantId);
    const status = (["open", "passed", "failed", "cancelled"] as const).find((s) => s === sp.get("status"));
    if (due) q = q.eq("status", "open");
    else if (status) q = q.eq("status", status);
    const mix = clean(sp.get("mix") ?? "");
    if (mix) q = q.ilike("mix_ref", `%${mix}%`);
    const { data, error, count } = await q.order("cast_date", { ascending: false }).order("created_at", { ascending: false }).range((page - 1) * PAGE, page * PAGE - 1);
    if (error) readFailed(error, "test samples");
    const rows = (data ?? []) as unknown as QualityTestSample[];
    const results: ResultLite[] = [];
    if (rows.length) {
      const r = await admin.from("quality_test_results").select("sample_id, age_days, specimen_no, strength_mpa").eq("tenant_id", tenantId).in("sample_id", rows.map((s) => s.id)).limit(5000);
      if (r.error) readFailed(r.error, "test results");
      results.push(...((r.data ?? []) as ResultLite[]));
    }
    const day = today();
    let samples = rows.map((s) => ({ ...s, summary: ageSummary(s, results.filter((r) => r.sample_id === s.id), day) }));
    if (due) samples = samples.filter((s) => s.summary.some((a) => a.state !== "complete" && a.due <= day));
    return NextResponse.json({ samples, total: count ?? samples.length, page, per: PAGE });
  } catch (e) {
    return failureResponse(e);
  }
}

export async function POST(request: NextRequest) {
  const gate = await openQualityRequest({ write: true });
  if (!gate.ok) return answer(gate);
  const req = gate.req;
  const { admin, tenantId } = req;
  const parsed = parseSampleCreate(await request.json().catch(() => null));
  if (!parsed.ok) return refuse(parsed.error);
  const { subjects: inputs, ...input } = parsed.value;
  try {
    if (input.project_id && !(await projectFor(admin, tenantId, input.project_id))) return refuse("That project was not found");
    if (input.check_id && !(await loadOne(admin, tenantId, "quality_checks", "id", input.check_id))) return refuse("That check was not found");
    const resolved = await resolveSubjects(admin, tenantId, inputs);
    if (!resolved.ok) return refuse(resolved.error);
    const project = input.project_id ? await projectFor(admin, tenantId, input.project_id) : null;
    const record = {
      ...input, tenant_id: tenantId, project_label: input.project_label ?? project?.label ?? null,
      place_label: input.place_label ?? resolved.value.place_label, status: sampleStatus(input, []), created_by: req.userId,
    };
    const { data, error } = await insertWithMasterRef<QualityTestSample>(admin, "quality_test_samples", tenantId, record, SAMPLE_COLS);
    if (error || !data) return writeFailed(error, "test sample");
    const subjectError = await insertSubjects(admin, tenantId, "sample", data.id, resolved.value.subjects);
    if (subjectError) {
      await admin.from("quality_test_samples").delete().eq("id", data.id).eq("tenant_id", tenantId);
      return writeFailed(subjectError, "test sample");
    }
    await log(req, "quality_test_samples", data.id, data.ref ?? data.mix_ref, "create");
    return NextResponse.json({ sample: { id: data.id, ref: data.ref } }, { status: 201 });
  } catch (e) {
    return failureResponse(e);
  }
}
