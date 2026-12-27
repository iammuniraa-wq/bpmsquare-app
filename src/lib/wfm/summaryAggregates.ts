import type { EmployeeDayRecord, EmployeeMonthSummary } from "./monthlySummary";

// The Time Summary screens used to receive every employee's every day (about 2 MB for a month) only to draw three
// donuts and a totals table. These are the figures they actually draw, worked out once on the server.

export const DAY_MIX_LABELS = ["Present", "Late", "Absent", "Leave", "Holiday", "Week off", "Incomplete"] as const;
export type DayMixLabel = (typeof DAY_MIX_LABELS)[number];
export type DayCounts = Record<DayMixLabel, number>;

/** The one status a day counts under in "How the month went". Order matters: holiday and leave outrank the rest. */
export function dayMixKey(d: Pick<EmployeeDayRecord, "holiday" | "on_leave" | "is_week_off" | "incomplete" | "absent" | "late" | "punches">): DayMixLabel | null {
  if (d.holiday) return "Holiday";
  if (d.on_leave) return "Leave";
  if (d.is_week_off) return "Week off";
  if (d.incomplete) return "Incomplete";
  if (d.absent) return "Absent";
  if (d.late) return "Late";
  if (d.punches > 0) return "Present";
  return null;
}

export function emptyDayCounts(): DayCounts {
  return Object.fromEntries(DAY_MIX_LABELS.map((l) => [l, 0])) as DayCounts;
}

export function dayCountsOf(days: EmployeeDayRecord[]): DayCounts {
  const counts = emptyDayCounts();
  for (const d of days) {
    const k = dayMixKey(d);
    if (k) counts[k]++;
  }
  return counts;
}

export function addDayCounts(rows: { day_counts: DayCounts }[]): DayCounts {
  const sum = emptyDayCounts();
  for (const r of rows) for (const l of DAY_MIX_LABELS) sum[l] += r.day_counts[l] ?? 0;
  return sum;
}

export type SummaryTotalsRow = Omit<EmployeeMonthSummary, "days"> & { day_counts: DayCounts };

export function summaryTotalsRow(s: EmployeeMonthSummary): SummaryTotalsRow {
  const { days, ...rest } = s;
  return { ...rest, day_counts: dayCountsOf(days) };
}

/** Largest number of employees whose full day records one request may ask for. */
export const MAX_DAY_DETAIL_IDS = 25;

/**
 * The ids a caller may have day detail for: requested ids, de-duplicated, narrowed to the caller's scope. An id
 * outside scope is dropped silently, never reported, so the answer does not reveal that it exists.
 */
export function idsWithinScope(requested: string[], scope: { unrestricted: boolean; employeeIds: string[] | null }): string[] {
  const unique = [...new Set(requested.filter(Boolean))];
  if (scope.unrestricted) return unique;
  const allowed = new Set(scope.employeeIds ?? []);
  return unique.filter((id) => allowed.has(id));
}
