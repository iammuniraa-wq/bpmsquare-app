import { NextResponse, type NextRequest } from "next/server";
import ExcelJS from "exceljs";
import { createAdminSupabase } from "@/lib/supabase-server";
import { requireWfmSupervisor } from "@/lib/wfm/server";
import { resolveWfmScope } from "@/lib/wfm/scope";
import { getMonthlySummary } from "@/lib/wfm/monthlySummary";
import { buildTimesheetWorkbook } from "@/lib/wfm/timesheetWorkbook";
import { timesheetPhotos } from "@/lib/wfm/profilePhoto";
import { MONTH_RE, scopeIds, timesheetAllowed, timesheetInputFor } from "@/lib/wfm/timesheetServer";

export const maxDuration = 60;

// GET /api/wfm/summary/timesheet?month=YYYY-MM[&employee_id=] -- one sheet per person for the month, scoped exactly
// like the summary screen. With employee_id, a workbook holding that person's Summary row and sheet only (404 outside
// the caller's scope; their own record is allowed too). Deliberately not on /api/v1: it is a print layout of data the API already serves.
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
  const employeeId = request.nextUrl.searchParams.get("employee_id");

  const scope = await resolveWfmScope(ctx);
  if (employeeId !== null && !timesheetAllowed(scope, employeeId)) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const admin = createAdminSupabase();

  const summaries = await getMonthlySummary(
    tenantId, month, employeeId !== null ? [employeeId] : scopeIds(scope),
    // Only "My timesheet" keeps someone left out of attendance reports; "Download all" never does.
    { includeExcluded: employeeId !== null && employeeId === scope.selfEmployeeId },
  );
  if (employeeId !== null && summaries.length === 0) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const workbook = new ExcelJS.Workbook();
  workbook.creator = "BPMSquare";
  const [input, photos] = await Promise.all([
    timesheetInputFor(admin, tenantId, month, summaries),
    timesheetPhotos(admin, tenantId, summaries.map((s) => s.employee_id)).catch(() => new Map<string, Buffer>()),
  ]);
  buildTimesheetWorkbook(workbook, input, photos);

  const one = employeeId !== null ? summaries[0] : null;
  const suffix = one ? `-${(one.employee_code || one.full_name).replace(/[^A-Za-z0-9_-]+/g, "_")}` : "";
  const buffer = await workbook.xlsx.writeBuffer();
  return new NextResponse(buffer as unknown as BodyInit, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="timesheets-${month}${suffix}.xlsx"`,
    },
  });
}
