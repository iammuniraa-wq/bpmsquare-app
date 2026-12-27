import type ExcelJS from "exceljs";
import type { buildTimesheetWorkbook } from "../timesheetWorkbook";
import type { EmployeeDayRecord, EmployeeMonthSummary } from "../monthlySummary";

// One month for three people covering every day status the timesheet knows, shared by the workbook golden test and
// the model test so the screen and the Excel file are checked against the same data.

const at = (date: string, time: string) => `${date}T${time}:00Z`;

function day(date: string, over: Partial<EmployeeDayRecord> = {}, spans: [string, string | null, string?][] = [], breaks: [string, string | null][] = []): EmployeeDayRecord {
  return {
    date,
    sessions: spans.map(([i, o, project], n) => ({
      in: at(date, i), out: o ? at(date, o) : null, project_id: project ?? null, gross_minutes: 0, break_minutes: 0, net_minutes: 0,
      breaks: n === 0 ? breaks.map(([s, e]) => ({ start: at(date, s), end: e ? at(date, e) : null, minutes: 0 })) : [],
    })),
    standard_minutes: spans.length ? 480 : 0, absent: false, on_leave: null, holiday: null, is_week_off: false,
    ...over,
  } as EmployeeDayRecord;
}

export const GOLDEN_PEOPLE: EmployeeMonthSummary[] = [
  {
    employee_id: "e2", full_name: "Zara Khan", employee_code: "EMP-2", employment_type: "contractor", site_name: "Yard",
    days: [
      day("2026-11-01", { is_week_off: true }),
      day("2026-11-02", {}, [["03:05", "13:00", "p1"]], [["08:15", "08:45"], ["11:45", "12:00"]]),
      day("2026-11-03", {}, [["03:00", "04:00", "p1"], ["05:00", "06:00", "p2"], ["07:00", "08:00"], ["09:00", "10:00", "p1"]]),
      day("2026-11-04", { absent: true, standard_minutes: 480 }),
      day("2026-11-05", {}, [["03:30", null]]),
    ],
  },
  {
    employee_id: "e1", full_name: "Asha Rao", employee_code: "EMP-1", employment_type: "full_time", site_name: "Office",
    days: [
      day("2026-11-01", { holiday: "Diwali" }),
      day("2026-11-02", { on_leave: { name: "Sick", category: "paid", half_day: true }, standard_minutes: 240 }, [["03:30", "08:00", "p2"]]),
      day("2026-11-03", { on_leave: { name: "Annual", category: "paid", half_day: false } }),
      day("2026-11-04", { holiday: "Bhai Dooj", standard_minutes: 0 }, [["04:00", "06:00"]]),
      day("2026-11-05", {}, [["03:30", "11:44"]]),
      day("2026-11-06", {}, [["03:30", "11:45"]], [["07:00", null]]),
      day("2026-11-30", {}, [["03:30", null]]),
    ],
  },
  {
    employee_id: "e3", full_name: "Asha Rao", employee_code: null, employment_type: "full_time", site_name: null,
    days: [day("2026-11-02", {}, [["03:30", "10:00"]])],
  },
] as EmployeeMonthSummary[];

export const GOLDEN_INPUT = {
  config: {
    deduct_breaks: true, timezone: "Asia/Kolkata",
    employment_types: [{ code: "full_time", label: "Employee" }, { code: "contractor", label: "Contractor" }],
  },
  projectNames: new Map([["p1", "Godrej"], ["p2", "Tata"]]),
  minMinutes: 15,
  todayKey: "2026-11-30",
  label: "November 2026",
  tenantName: "Acme",
} as Omit<Parameters<typeof buildTimesheetWorkbook>[1], "summaries">;

export function dumpWorkbook(wb: ExcelJS.Workbook) {
  return wb.worksheets.map((ws) => {
    const cells: Record<string, unknown> = {};
    ws.eachRow({ includeEmpty: false }, (row) => {
      row.eachCell({ includeEmpty: false }, (cell) => {
        const fill = cell.fill as { fgColor?: { argb?: string } } | undefined;
        cells[cell.address] = [cell.value, fill?.fgColor?.argb ?? null, !!cell.font?.bold, cell.font?.color?.argb ?? null];
      });
    });
    return {
      name: ws.name,
      widths: ws.columns?.map((c) => c.width) ?? [],
      merges: [...((ws.model as { merges?: string[] }).merges ?? [])].sort(),
      views: ws.views,
      cells,
    };
  });
}
