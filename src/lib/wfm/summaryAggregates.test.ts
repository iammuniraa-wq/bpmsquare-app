import { describe, expect, it } from "vitest";
import { addDayCounts, dayCountsOf, idsWithinScope, summaryTotalsRow } from "./summaryAggregates";
import type { EmployeeDayRecord, EmployeeMonthSummary } from "./monthlySummary";

const day = (o: Partial<EmployeeDayRecord>): EmployeeDayRecord => ({
  date: "2026-12-01", holiday: null, on_leave: null, is_week_off: false, incomplete: false, absent: false, late: false, punches: 0,
  ...o,
}) as EmployeeDayRecord;

// The exact loop SummaryClient ran in the browser before the counts moved to the server.
function oldClientMix(rows: { days: EmployeeDayRecord[] }[]) {
  const counts = { Present: 0, Late: 0, Absent: 0, Leave: 0, Holiday: 0, "Week off": 0, Incomplete: 0 };
  for (const emp of rows) {
    for (const d of emp.days) {
      if (d.holiday) counts.Holiday++;
      else if (d.on_leave) counts.Leave++;
      else if (d.is_week_off) counts["Week off"]++;
      else if (d.incomplete) counts.Incomplete++;
      else if (d.absent) counts.Absent++;
      else if (d.late) counts.Late++;
      else if (d.punches > 0) counts.Present++;
    }
  }
  return counts;
}

const DAYS: EmployeeDayRecord[] = [
  day({ punches: 2 }),
  day({ punches: 2, late: true }),
  day({ absent: true }),
  day({ on_leave: { name: "Sick", category: "paid", half_day: false } }),
  day({ holiday: "Eid", punches: 2 }),
  day({ is_week_off: true }),
  day({ incomplete: true, punches: 1 }),
  day({ holiday: "Eid", on_leave: { name: "Sick", category: "paid", half_day: false } }),
  day({}),
];

describe("summary aggregates", () => {
  it("day counts equal what the browser used to work out from the full rows", () => {
    const people = [{ days: DAYS }, { days: DAYS.slice(0, 4) }, { days: [] }];
    const rows = people.map((p) => ({ day_counts: dayCountsOf(p.days) }));
    expect(addDayCounts(rows)).toEqual(oldClientMix(people));
  });

  it("a totals row keeps every total and drops the day records", () => {
    const s = { employee_id: "e1", full_name: "Asha", days: DAYS, totals: { days_present: 4 } } as unknown as EmployeeMonthSummary;
    const r = summaryTotalsRow(s);
    expect("days" in r).toBe(false);
    expect(r.totals).toBe(s.totals);
    expect(r.day_counts.Holiday).toBe(2);
  });

  it("is far smaller than the full rows for a realistic month", () => {
    const full = Array.from({ length: 97 }, (_, i) => ({
      employee_id: `e${i}`, employee_code: `EMP-${i}`, full_name: `Person ${i}`, employment_type: "full_time",
      shift_name: "Day", site_id: "s", site_name: "Site", totals: { days_present: 22 },
      days: Array.from({ length: 31 }, (_, d) => ({
        ...day({ date: `2026-12-${String(d + 1).padStart(2, "0")}`, punches: 4 }),
        first_in: "2026-12-01T05:00:00.000Z", last_out: "2026-12-01T14:00:00.000Z",
        sessions: [{ in: "2026-12-01T05:00:00.000Z", out: "2026-12-01T14:00:00.000Z", gross_minutes: 540, break_minutes: 30, net_minutes: 510, project_id: null,
          breaks: [{ start: "2026-12-01T09:00:00.000Z", end: "2026-12-01T09:30:00.000Z", minutes: 30 }] }],
        breaks: [{ start: "2026-12-01T09:00:00.000Z", end: "2026-12-01T09:30:00.000Z", minutes: 30 }],
        gross_minutes: 540, break_minutes: 30, net_minutes: 510, is_night_shift: false, night_allowance_amount: 0,
        ot_minutes: 0, ot_counted_minutes: 0, ot_below_minimum: false, standard_minutes: 480, actual_minutes: 30,
        ot_pending_minutes: 0, ot_segments: [],
      })),
    })) as unknown as EmployeeMonthSummary[];
    const fullBytes = JSON.stringify(full).length;
    const totalsBytes = JSON.stringify(full.map(summaryTotalsRow)).length;
    expect(totalsBytes * 20).toBeLessThan(fullBytes);
  });

  it("day detail ids are narrowed to the caller's scope and de-duplicated", () => {
    expect(idsWithinScope(["a", "b", "a", ""], { unrestricted: true, employeeIds: null })).toEqual(["a", "b"]);
    expect(idsWithinScope(["a", "x"], { unrestricted: false, employeeIds: ["a", "b"] })).toEqual(["a"]);
    expect(idsWithinScope(["a"], { unrestricted: false, employeeIds: [] })).toEqual([]);
  });
});
