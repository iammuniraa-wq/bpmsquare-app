import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { buildTimesheetWorkbook, signedText, timesheetDay, timesheetTotals } from "./timesheetWorkbook";
import type { EmployeeDayRecord, EmployeeMonthSummary } from "./monthlySummary";

const at = (date: string, time: string) => `${date}T${time}:00Z`;

function day(date: string, over: Partial<EmployeeDayRecord> = {}, spans: [string, string | null][] = [], breaks: [string, string | null][] = []): EmployeeDayRecord {
  return {
    date,
    sessions: spans.map(([i, o], n) => ({
      in: at(date, i), out: o ? at(date, o) : null, project_id: "p1", gross_minutes: 0, break_minutes: 0, net_minutes: 0,
      breaks: n === 0 ? breaks.map(([s, e]) => ({ start: at(date, s), end: e ? at(date, e) : null, minutes: 0 })) : [],
    })),
    standard_minutes: 480, absent: spans.length === 0, on_leave: null, holiday: null, is_week_off: false,
    ...over,
  } as EmployeeDayRecord;
}

const input = {
  config: { deduct_breaks: true, timezone: "UTC", employment_types: [{ code: "full_time", label: "Employee" }] },
  projectNames: new Map([["p1", "Godrej"]]),
  minMinutes: 15,
  todayKey: "2026-11-30",
} as Parameters<typeof buildTimesheetWorkbook>[1];

describe("timesheet day", () => {
  it("splits a session at its breaks and adds the stretches up", () => {
    const d = timesheetDay(day("2026-11-02", {}, [["08:05", "18:00"]], [["13:45", "14:15"], ["16:45", "17:00"]]), input);
    expect(d.stretches).toHaveLength(3);
    expect([d.worked, d.diff, d.project]).toEqual([550, 70, "Godrej"]);
  });

  it("keeps breaks inside the time when the workspace does not deduct them", () => {
    const gross = { ...input, config: { ...input.config, deduct_breaks: false } };
    const d = timesheetDay(day("2026-11-02", {}, [["09:00", "17:00"]], [["13:00", "14:00"]]), gross);
    expect([d.stretches.length, d.worked]).toEqual([1, 480]);
  });

  it("ignores extra or short time under the minimum and counts it at the minimum", () => {
    expect(timesheetDay(day("2026-11-11", {}, [["09:00", "17:14"]]), input).diff).toBe(0);
    expect(timesheetDay(day("2026-11-23", {}, [["09:00", "17:15"]]), input).diff).toBe(15);
    expect(timesheetDay(day("2026-11-12", {}, [["09:00", "16:50"]]), input).diff).toBe(0);
    expect(timesheetDay(day("2026-11-21", { standard_minutes: 360 }, [["08:35", "14:10"]]), input).diff).toBe(-25);
  });

  it("does not count absence, leave or a missing check-out as short hours", () => {
    const days = [
      timesheetDay(day("2026-11-10"), input),
      timesheetDay(day("2026-11-16", { on_leave: { name: "Sick", category: "paid", half_day: false }, standard_minutes: 0, absent: false }), input),
      timesheetDay(day("2026-11-17", {}, [["08:18", null]]), input),
      timesheetDay(day("2026-11-15", { is_week_off: true, standard_minutes: 0, absent: false }, [["09:00", "11:00"]]), input),
    ];
    expect(days.map((d) => d.status)).toEqual(["absent", "leave", "missing", "worked"]);
    expect(timesheetTotals(days)).toEqual({ present: 1, absent: 1, leave: 1, toCheck: 1, worked: 120, extra: 120, short: 0, net: 120 });
  });

  it("treats a session still open today as running", () => {
    expect(timesheetDay(day("2026-11-30", {}, [["09:00", null]]), input).status).toBe("pending");
  });

  it("writes signed hours the way the client does", () => {
    expect([signedText(70), signedText(-160), signedText(55), signedText(0)]).toEqual(["+1h 10m", "-2h 40m", "+55m", "0m"]);
  });
});

describe("timesheet workbook", () => {
  const person = (name: string, days: EmployeeDayRecord[]) =>
    ({ full_name: name, employee_code: "EMP-1", employment_type: "full_time", site_name: "Office", days }) as EmployeeMonthSummary;

  it("has a summary plus one sheet per person with unique names", async () => {
    const wb = new ExcelJS.Workbook();
    buildTimesheetWorkbook(wb, {
      ...input, label: "November 2026", tenantName: "Acme",
      summaries: [person("Asha", [day("2026-11-02", {}, [["09:00", "18:00"]])]), person("Asha", [day("2026-11-02")])],
    });
    expect(wb.worksheets.map((s) => s.name)).toEqual(["Summary", "Asha", "Asha (2)"]);
    const reread = new ExcelJS.Workbook();
    await reread.xlsx.load(await wb.xlsx.writeBuffer());
    expect(reread.getWorksheet("Summary")!.getRow(4).getCell(10).value).toBe("+1h 00m");
    expect(reread.getWorksheet("Asha")!.getRow(4).getCell(13).value).toBe("9:00");
  });

  it("adds columns when a day has more than three stretches", () => {
    const wb = new ExcelJS.Workbook();
    buildTimesheetWorkbook(wb, {
      ...input, label: "November 2026", tenantName: "Acme",
      summaries: [person("Ravi", [day("2026-11-02", {}, [["08:00", "09:00"], ["10:00", "11:00"], ["12:00", "13:00"], ["14:00", "15:00"]])])],
    });
    expect(wb.getWorksheet("Ravi")!.getRow(3).getCell(16).value).toBe("Total Working Hours");
  });
});
