import { NextResponse, type NextRequest } from "next/server";
import ExcelJS from "exceljs";
import { createAdminSupabase } from "@/lib/supabase-server";
import { requireWfmSupervisor, getWfmConfig } from "@/lib/wfm/server";
import { resolveWfmScope } from "@/lib/wfm/scope";
import { getMonthlySummary } from "@/lib/wfm/monthlySummary";
import { buildTimesheetWorkbook } from "@/lib/wfm/timesheetWorkbook";

export const maxDuration = 60;

const MONTH_RE = /^\d{4}-\d{2}$/;

// GET /api/wfm/summary/timesheet?month=YYYY-MM -- one sheet per person for the month, scoped exactly like the
// summary screen. Deliberately not on /api/v1: it is a print layout of data the API already serves.
export async function GET(request: NextRequest) {
  let ctx;
  try {
    ctx = await requireWfmSupervisor();
  } catch (e: unknown) {
    const err = e as { status: number; message: string };
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  const { tenantId } = ctx;

  const month = request.nextUrl.searchParams.get("month");
  if (!month || !MONTH_RE.test(month)) {
    return NextResponse.json({ error: "month (YYYY-MM) is required" }, { status: 400 });
  }

  const scope = await resolveWfmScope(ctx);
  const employeeIds = scope.unrestricted ? undefined : (scope.employeeIds ?? []);
  const admin = createAdminSupabase();

  const [summaries, config, { data: tenantRow }] = await Promise.all([
    getMonthlySummary(tenantId, month, employeeIds),
    getWfmConfig(admin, tenantId),
    admin.from("tenants").select("name").eq("id", tenantId).maybeSingle(),
  ]);

  const projectIds = [...new Set(summaries.flatMap((s) => s.days.flatMap((d) => d.sessions.map((x) => x.project_id))).filter((id): id is string => !!id))];
  const { data: projects } = projectIds.length
    ? await admin.from("wfm_projects").select("id, name").eq("tenant_id", tenantId).in("id", projectIds)
    : { data: [] };

  const workbook = new ExcelJS.Workbook();
  workbook.creator = "BPMSquare";
  buildTimesheetWorkbook(workbook, {
    summaries,
    config,
    label: new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }),
    tenantName: (tenantRow?.name as string | undefined) ?? "",
    projectNames: new Map((projects ?? []).map((p) => [p.id as string, p.name as string])),
    minMinutes: config.timesheet_min_minutes ?? 0,
    todayKey: new Intl.DateTimeFormat("en-CA", { timeZone: config.timezone }).format(new Date()),
  });

  const buffer = await workbook.xlsx.writeBuffer();
  return new NextResponse(buffer as unknown as BodyInit, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="timesheets-${month}.xlsx"`,
    },
  });
}
