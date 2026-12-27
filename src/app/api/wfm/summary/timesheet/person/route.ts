import { NextResponse, type NextRequest } from "next/server";
import { createAdminSupabase } from "@/lib/supabase-server";
import { requireWfmSupervisor } from "@/lib/wfm/server";
import { resolveWfmScope } from "@/lib/wfm/scope";
import { daysInMonth, getMonthlySummary } from "@/lib/wfm/monthlySummary";
import { timesheetPersonView } from "@/lib/wfm/timesheetModel";
import { filterTimesheetPeople, listSummaryEmployees, MONTH_RE, scopeIds, timesheetAllowed, timesheetInputFor } from "@/lib/wfm/timesheetServer";
import { readPhotoVersions } from "@/lib/wfm/profilePhoto";

export const maxDuration = 60;

// GET /api/wfm/summary/timesheet/person?month=&employee_id=[&q=&site_id=&type=] -- one person's monthly timesheet as
// the workbook prints it, plus the previous and next person in the same filtered order. 404 for anyone outside the
// caller's scope or tenant, never a hint that the id exists.
export async function GET(request: NextRequest) {
  let ctx;
  try {
    ctx = await requireWfmSupervisor();
  } catch (e: unknown) {
    const err = e as { status: number; message: string };
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  const { tenantId } = ctx;
  const params = request.nextUrl.searchParams;
  const month = params.get("month");
  const employeeId = params.get("employee_id") ?? "";
  if (!month || !MONTH_RE.test(month)) return NextResponse.json({ error: "month (YYYY-MM) is required" }, { status: 400 });

  const scope = await resolveWfmScope(ctx);
  if (!employeeId || !timesheetAllowed(scope, employeeId)) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const admin = createAdminSupabase();
  const [summaries, people, photos] = await Promise.all([
    // "My timesheet" still opens for someone left out of attendance reports; a colleague who is left out does not.
    getMonthlySummary(tenantId, month, [employeeId], { includeExcluded: employeeId === scope.selfEmployeeId }),
    listSummaryEmployees(admin, tenantId, daysInMonth(month), scopeIds(scope)),
    readPhotoVersions(admin, tenantId, [employeeId]).catch(() => null),
  ]);
  const person = summaries.find((s) => s.employee_id === employeeId);
  if (!person) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const input = await timesheetInputFor(admin, tenantId, month, summaries);
  const order = filterTimesheetPeople(people, { q: params.get("q"), site_id: params.get("site_id"), type: params.get("type") }, input.config);
  const at = order.findIndex((p) => p.employee_id === employeeId);
  return NextResponse.json({
    ...timesheetPersonView(person, input),
    label: input.label,
    min_minutes: input.minMinutes,
    photo_v: photos?.versions.get(employeeId) ?? null,
    prev_id: at > 0 ? order[at - 1].employee_id : null,
    next_id: at >= 0 && at < order.length - 1 ? order[at + 1].employee_id : null,
  });
}
