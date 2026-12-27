import { NextResponse, type NextRequest } from "next/server";
import { createAdminSupabase } from "@/lib/supabase-server";
import { requireWfmSupervisor } from "@/lib/wfm/server";
import { resolveWfmScope } from "@/lib/wfm/scope";
import { daysInMonth, getMonthlySummary } from "@/lib/wfm/monthlySummary";
import { timesheetListRow, typeLabelOf } from "@/lib/wfm/timesheetModel";
import { filterTimesheetPeople, listSummaryEmployees, MONTH_RE, scopeIds, timesheetInputFor } from "@/lib/wfm/timesheetServer";
import { readPhotoVersions } from "@/lib/wfm/profilePhoto";

export const maxDuration = 60;

const MAX_PAGE_SIZE = 50;

// GET /api/wfm/summary/timesheet/list?month=&page=&page_size=20&q=&site_id=&type= -- the Summary sheet of the monthly
// timesheet as a paged list. Identity rows decide who is on the page; hours are worked out for that page only.
// Scoped exactly as the download (requireWfmSupervisor + resolveWfmScope).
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
  if (!month || !MONTH_RE.test(month)) return NextResponse.json({ error: "month (YYYY-MM) is required" }, { status: 400 });
  const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, Number(params.get("page_size")) || 20));
  const requestedPage = Math.max(1, Math.floor(Number(params.get("page")) || 1));

  const scope = await resolveWfmScope(ctx);
  const admin = createAdminSupabase();
  const people = await listSummaryEmployees(admin, tenantId, daysInMonth(month), scopeIds(scope));
  const base = await timesheetInputFor(admin, tenantId, month, []);
  const filtered = filterTimesheetPeople(people, { q: params.get("q"), site_id: params.get("site_id"), type: params.get("type") }, base.config);

  const total = filtered.length;
  const page = Math.min(requestedPage, Math.max(1, Math.ceil(total / pageSize)));
  const pagePeople = filtered.slice((page - 1) * pageSize, page * pageSize);
  const pageIds = pagePeople.map((p) => p.employee_id);

  const [summaries, photos] = await Promise.all([
    pageIds.length ? getMonthlySummary(tenantId, month, pageIds) : Promise.resolve([]),
    readPhotoVersions(admin, tenantId, pageIds).catch(() => null),
  ]);
  const input = await timesheetInputFor(admin, tenantId, month, summaries);
  const byId = new Map(summaries.map((s) => [s.employee_id, s]));
  const rows = pagePeople
    .map((p) => byId.get(p.employee_id))
    .filter((s): s is NonNullable<typeof s> => !!s)
    .map((s) => ({ ...timesheetListRow(s, input), photo_v: photos?.versions.get(s.employee_id) ?? null }));

  const siteMap = new Map(people.filter((p) => p.site_id).map((p) => [p.site_id as string, p.site_name ?? ""]));
  const typeCodes = [...new Set(people.map((p) => p.employment_type))];
  return NextResponse.json({
    rows,
    total,
    page,
    page_size: pageSize,
    label: input.label,
    // "My timesheet": the caller's own record, opened through the person route (timesheetAllowed).
    self_id: scope.selfEmployeeId,
    min_minutes: input.minMinutes,
    filters: {
      sites: [...siteMap.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
      types: typeCodes.map((code) => ({ code, label: typeLabelOf(code, input.config) })),
    },
  });
}
