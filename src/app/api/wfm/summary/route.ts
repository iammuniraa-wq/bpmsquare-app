import { NextResponse, type NextRequest } from "next/server";
import { createAdminSupabase } from "@/lib/supabase-server";
import { requireWfmSupervisor, getWfmConfig } from "@/lib/wfm/server";
import { resolveWfmScope } from "@/lib/wfm/scope";
import { getMonthlySummary, getSummaryForRange, MAX_RANGE_DAYS, type EmployeeMonthSummary } from "@/lib/wfm/monthlySummary";
import { addDayCounts, idsWithinScope, MAX_DAY_DETAIL_IDS, summaryTotalsRow } from "@/lib/wfm/summaryAggregates";
import { trace } from "@/lib/trace";

// Capped deliberately (2026-09-23): this route was observed running 300-546s
// on bim.bpmsquare.com before the instance was killed, burning compute and
// holding memory that took neighbouring requests down with it. Failing at 60s
// is worse for one caller and far better for everyone sharing the instance.
export const maxDuration = 60;

const MONTH_RE = /^\d{4}-\d{2}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// GET /api/wfm/summary?month=YYYY-MM (a calendar month) OR
// ?from=YYYY-MM-DD&to=YYYY-MM-DD (a custom range, owner decision 2026-09-09
// -- capped at MAX_RANGE_DAYS). Every active employee (or the caller's
// subtree).
//
// &detail= picks how much comes back (2026-12-27):
//   totals      rows without `days`, plus day_counts per row and day_mix overall (the screens)
//   days&ids=a,b  full day records for at most MAX_DAY_DETAIL_IDS employees, narrowed to scope
//   (absent)    every row with every day, as before, for any caller that still needs it
export async function GET(request: NextRequest) {
  const tr = trace("wfm/summary");
  let ctx;
  try {
    tr.stage("requireWfmSupervisor");
    ctx = await requireWfmSupervisor();
  } catch (e: unknown) {
    const err = e as { status: number; message: string };
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  const { tenantId } = ctx;

  const params = request.nextUrl.searchParams;
  const month = params.get("month");
  const from = params.get("from");
  const to = params.get("to");
  const detail = params.get("detail");
  if (detail !== null && detail !== "totals" && detail !== "days") {
    return NextResponse.json({ error: "detail must be totals or days" }, { status: 400 });
  }

  // The month/range view is scoped to the caller's subtree, so a site
  // supervisor's export contains their own site only -- previously every
  // supervisor received every employee's hours and filtered them in the browser.
  tr.stage("resolveWfmScope");
  const scope = await resolveWfmScope(ctx);
  let employeeIds = scope.unrestricted ? undefined : (scope.employeeIds ?? []);

  if (detail === "days") {
    const requested = (params.get("ids") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    if (requested.length > MAX_DAY_DETAIL_IDS) {
      return NextResponse.json({ error: `ids can name at most ${MAX_DAY_DETAIL_IDS} employees` }, { status: 400 });
    }
    // Tenant and scope are applied before anything is read: buildSummaries filters on tenant_id, and an id outside
    // the caller's scope is dropped here.
    employeeIds = idsWithinScope(requested, scope);
  }

  tr.stage("getWfmConfig");
  const config = await getWfmConfig(createAdminSupabase(), tenantId);

  const shape = (summaries: EmployeeMonthSummary[]) => {
    if (detail !== "totals") return { employees: summaries };
    const rows = summaries.map(summaryTotalsRow);
    return { employees: rows, day_mix: addDayCounts(rows) };
  };

  if (from || to) {
    if (!from || !DATE_RE.test(from) || !to || !DATE_RE.test(to)) {
      return NextResponse.json({ error: "from and to (YYYY-MM-DD) are both required for a custom range" }, { status: 400 });
    }
    const summaries = employeeIds && employeeIds.length === 0 ? [] : await getSummaryForRange(tenantId, from, to, employeeIds);
    if (!summaries) {
      return NextResponse.json({ error: `to must be on or after from, and the range can't exceed ${MAX_RANGE_DAYS} days` }, { status: 400 });
    }
    return NextResponse.json({
      range: { from, to },
      ...shape(summaries),
      deduct_breaks: config.deduct_breaks,
      timezone: config.timezone,
    });
  }

  if (!month || !MONTH_RE.test(month)) {
    return NextResponse.json({ error: "month (YYYY-MM), or from/to (YYYY-MM-DD), is required" }, { status: 400 });
  }
  tr.stage(`getMonthlySummary(${employeeIds ? employeeIds.length + " employees" : "unrestricted"})`);
  let summaries;
  try {
    summaries = employeeIds && employeeIds.length === 0 ? [] : await getMonthlySummary(tenantId, month, employeeIds);
  } catch (e) {
    // Surfaced rather than swallowed: the caps and the memory guard exist to
    // turn a silent instance kill into a message, so it has to reach both the
    // log and the caller.
    const msg = e instanceof Error ? e.message : String(e);
    console.error(`[wfm/summary] ${msg}`);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
  tr.done(`${summaries.length} rows`);
  return NextResponse.json({
    month,
    ...shape(summaries),
    deduct_breaks: config.deduct_breaks,
    timezone: config.timezone,
  });
}
