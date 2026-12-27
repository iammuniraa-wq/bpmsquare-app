import "server-only";

import type { createAdminSupabase } from "@/lib/supabase-server";
import { readAllPages } from "@/lib/pagedRead";
import { getWfmConfig, dateKeyInTz } from "./server";
import type { EmployeeMonthSummary } from "./monthlySummary";
import { inRangeOrFilter, isEmployeeInRange, obsoleteLabel } from "./obsolete";
import { sortTimesheetPeople, type TimesheetInput } from "./timesheetModel";
import type { WfmScope } from "./scope";
import { reportExcludedIds } from "./reportExclusion";

type Admin = ReturnType<typeof createAdminSupabase>;

export const MONTH_RE = /^\d{4}-\d{2}$/;

export const monthLabel = (month: string) =>
  new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

/** Everything the timesheet needs besides the summaries. One place, so the download and the screen cannot drift. */
export async function timesheetInputFor(admin: Admin, tenantId: string, month: string, summaries: EmployeeMonthSummary[]): Promise<TimesheetInput> {
  const projectIds = [...new Set(summaries.flatMap((s) => s.days.flatMap((d) => d.sessions.map((x) => x.project_id))).filter((id): id is string => !!id))];
  const [config, { data: tenantRow }, { data: projects }] = await Promise.all([
    getWfmConfig(admin, tenantId),
    admin.from("tenants").select("name").eq("id", tenantId).maybeSingle(),
    projectIds.length
      ? admin.from("wfm_projects").select("id, name").eq("tenant_id", tenantId).in("id", projectIds)
      : Promise.resolve({ data: [] as { id: string; name: string }[] }),
  ]);
  return {
    summaries,
    config,
    label: monthLabel(month),
    tenantName: (tenantRow?.name as string | undefined) ?? "",
    projectNames: new Map(((projects ?? []) as { id: string; name: string }[]).map((p) => [p.id, p.name])),
    minMinutes: config.timesheet_min_minutes ?? 0,
    todayKey: dateKeyInTz(new Date(), config.timezone),
  };
}

export type TimesheetPerson = {
  employee_id: string;
  employee_code: string | null;
  full_name: string;
  employment_type: string;
  site_id: string | null;
  site_name: string | null;
};

/**
 * Who appears in the month's timesheets, identity only (no hours): the same employee filter buildSummaries uses
 * (active, or obsolete with valid_to inside the month), so the list and the workbook hold the same people.
 * `employeeIds` undefined = unrestricted; an empty array = nobody.
 */
export async function listSummaryEmployees(admin: Admin, tenantId: string, dates: string[], employeeIds?: string[]): Promise<TimesheetPerson[]> {
  if (employeeIds && employeeIds.length === 0) return [];
  const [{ data: employees }, { data: sites }, excluded] = await Promise.all([
    readAllPages((lo, hi) => {
      let q = admin
        .from("employees")
        .select("id, employee_code, first_name, last_name, employment_type, site_id, status, valid_to")
        .eq("tenant_id", tenantId)
        .or(inRangeOrFilter(dates[0]));
      if (employeeIds) q = q.in("id", employeeIds);
      return q.order("id", { ascending: true }).range(lo, hi);
    }),
    admin.from("wfm_sites").select("id, name").eq("tenant_id", tenantId),
    // "Leave out of attendance reports": the list (and so "Download all" and the pager) never holds them.
    reportExcludedIds(admin, tenantId),
  ]);
  const siteById = new Map(((sites ?? []) as { id: string; name: string }[]).map((s) => [s.id, s.name]));
  return (employees ?? [])
    .filter((e) => isEmployeeInRange(e, dates[0], dates[dates.length - 1]) && !excluded.has(e.id as string))
    .map((e) => ({
      employee_id: e.id as string,
      employee_code: (e.employee_code as string | null) ?? null,
      full_name: obsoleteLabel([e.first_name, e.last_name].filter(Boolean).join(" "), e),
      employment_type: e.employment_type as string,
      site_id: (e.site_id as string | null) ?? null,
      site_name: e.site_id ? (siteById.get(e.site_id as string) ?? null) : null,
    }));
}

export type TimesheetFilters = { q?: string | null; site_id?: string | null; type?: string | null };

/** The filtered people in the workbook's order. */
export function filterTimesheetPeople(people: TimesheetPerson[], filters: TimesheetFilters, config: TimesheetInput["config"]): TimesheetPerson[] {
  const q = (filters.q ?? "").trim().toLowerCase();
  return sortTimesheetPeople(people.filter((p) => {
    if (filters.site_id && p.site_id !== filters.site_id) return false;
    if (filters.type && p.employment_type !== filters.type) return false;
    return !q || p.full_name.toLowerCase().includes(q) || (p.employee_code ?? "").toLowerCase().includes(q);
  }), config);
}

/** The employee ids a timesheet route may read for this caller: undefined = unrestricted. */
export const scopeIds = (scope: WfmScope): string[] | undefined => (scope.unrestricted ? undefined : (scope.employeeIds ?? []));

/** Is this employee in the caller's team? Tenant is enforced again by every read (tenant_id filter). */
export const timesheetInScope = (scope: WfmScope, employeeId: string): boolean =>
  scope.unrestricted || (scope.employeeIds ?? []).includes(employeeId);

/**
 * May this caller open this one timesheet? Their team, plus their own record ("My timesheet", owner decision
 * 2026-12-27, for transparency). Own means scope.selfEmployeeId, the caller's linked employee, never an id from the
 * request; "Download all" and the list stay the team only.
 */
export const timesheetAllowed = (scope: WfmScope, employeeId: string): boolean =>
  timesheetInScope(scope, employeeId) || (!!scope.selfEmployeeId && scope.selfEmployeeId === employeeId);
