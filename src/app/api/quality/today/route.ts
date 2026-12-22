import { NextResponse, type NextRequest } from "next/server";
import { ageSummary, type AgeSummary } from "@/lib/quality/strength";
import { planToday, waitingForRelease } from "@/lib/quality/todayServer";
import { isIsoDay, today } from "@/lib/quality/writes";
import { answer, failureResponse, loadQualitySettings, openQualityRequest, planAvailable, readFailed, TEMPLATE_COLS } from "@/lib/quality/server";

// GET /api/quality/today?date=   what needs doing: checks from the production plan (only where it is on), tests due, inspections waiting,
//     pieces waiting for release, the caller's drafts and the open NCRs.

export async function GET(request: NextRequest) {
  const gate = await openQualityRequest();
  if (!gate.ok) return answer(gate);
  const { admin, tenantId, userId, canEdit } = gate.req;
  const asked = request.nextUrl.searchParams.get("date");
  const day = isIsoDay(asked) ? asked : today();
  try {
    const { settings } = await loadQualitySettings(admin, tenantId);
    const hasPlan = await planAvailable(admin, tenantId);
    const [plan, release, templates, drafts, rfis, samples, ncrs] = await Promise.all([
      hasPlan ? planToday(admin, tenantId, day, settings.stages) : Promise.resolve({ due: [], planned: [] }),
      waitingForRelease(admin, tenantId, day),
      admin.from("quality_templates").select(TEMPLATE_COLS).eq("tenant_id", tenantId).eq("active", true).order("name").limit(500),
      admin.from("quality_checks").select("id, ref, template_name, check_date, project_label, place_label").eq("tenant_id", tenantId).eq("status", "draft").eq("created_by", userId).order("created_at", { ascending: false }).limit(50),
      admin.from("quality_checks").select("id, ref, template_name, rfi, project_label").eq("tenant_id", tenantId).eq("rfi_status", "requested").neq("status", "cancelled").limit(100),
      admin.from("quality_test_samples").select("id, ref, mix_ref, cast_date, specimen, diameter_mm, height_mm, side_mm, required_mpa, ages, specimens_per_age").eq("tenant_id", tenantId).eq("status", "open").order("cast_date").limit(300),
      admin.from("quality_ncrs").select("id, hold").eq("tenant_id", tenantId).in("status", ["open", "in_approval"]).limit(1000),
    ]);
    for (const r of [templates, drafts, rfis, samples, ncrs]) if (r.error) readFailed(r.error, "today's list");

    const open = (samples.data ?? []) as unknown as (Parameters<typeof ageSummary>[0] & { id: string; ref: string | null; mix_ref: string })[];
    const results: { sample_id: string; age_days: number; specimen_no: number; strength_mpa: number }[] = [];
    if (open.length) {
      const r = await admin.from("quality_test_results").select("sample_id, age_days, specimen_no, strength_mpa").eq("tenant_id", tenantId).in("sample_id", open.map((s) => s.id)).limit(5000);
      if (r.error) readFailed(r.error, "test results");
      results.push(...((r.data ?? []) as typeof results));
    }
    const testsDue = open.flatMap((s) => ageSummary(s, results.filter((r) => r.sample_id === s.id), day)
      .filter((a: AgeSummary) => a.state === "due" || a.state === "overdue" || (a.state === "partial" && a.due <= day))
      .map((a) => ({ id: s.id, ref: s.ref, mix_ref: s.mix_ref, age: a.age, due: a.due })))
      .sort((a, b) => a.due.localeCompare(b.due));
    const openNcrs = (ncrs.data ?? []) as { hold: boolean }[];

    return NextResponse.json({
      date: day, planAvailable: hasPlan, canEdit, due: plan.due, planned: plan.planned, release, testsDue,
      templates: templates.data ?? [], drafts: drafts.data ?? [], rfis: rfis.data ?? [],
      ncrs: { open: openNcrs.length, held: openNcrs.filter((n) => n.hold).length },
    });
  } catch (e) {
    return failureResponse(e);
  }
}
