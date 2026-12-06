import ExcelJS from "exceljs";
import type { WfmConfig } from "@/lib/constants";
import type { EmployeeDayRecord, EmployeeMonthSummary } from "./monthlySummary";
import { uniqueSheetName } from "./reportRules";

// The monthly timesheet a client keeps per person: one sheet each, with every in/out stretch, the day's total and
// the extra or short time against standard hours, plus a first sheet listing everyone's totals.
//
// Every duration is worked out from the clock times as printed (whole minutes), so a reader checking a row by hand
// gets the same answer. That can differ by a minute from reports that round from the punch timestamps.

export type TimesheetInput = {
  summaries: EmployeeMonthSummary[];
  config: Pick<WfmConfig, "employment_types" | "deduct_breaks" | "timezone">;
  label: string;
  tenantName: string;
  projectNames: Map<string, string>;
  /** Extra or short time under this many minutes is not counted. */
  minMinutes: number;
  /** YYYY-MM-DD in the workspace timezone: an open session today is still running, not missing. */
  todayKey: string;
};

type Stretch = { in: number; out: number | null };

export type TimesheetDay = {
  date: string;
  stretches: Stretch[];
  project: string;
  status: "worked" | "absent" | "missing" | "leave" | "holiday" | "off" | "pending";
  note: string;
  worked: number;
  /** Positive extra, negative short, 0 when under the minimum or not counted. */
  diff: number;
};

export type TimesheetTotals = {
  present: number; absent: number; leave: number; toCheck: number;
  worked: number; extra: number; short: number; net: number;
};

const minuteOf = (iso: string) => Math.floor(new Date(iso).getTime() / 60000);

function stretchesOf(day: EmployeeDayRecord, deductBreaks: boolean): Stretch[] {
  const out: Stretch[] = [];
  for (const s of day.sessions) {
    let start = minuteOf(s.in);
    if (deductBreaks) {
      for (const b of s.breaks) {
        const from = minuteOf(b.start);
        if (from > start) out.push({ in: start, out: from });
        if (!b.end) { start = Number.NaN; break; }
        start = Math.max(start, minuteOf(b.end));
      }
    }
    if (Number.isNaN(start)) continue;
    const end = s.out ? minuteOf(s.out) : null;
    if (end === null || end > start) out.push({ in: start, out: end });
  }
  return out;
}

export function timesheetDay(day: EmployeeDayRecord, input: Pick<TimesheetInput, "config" | "projectNames" | "minMinutes" | "todayKey">): TimesheetDay {
  const stretches = stretchesOf(day, input.config.deduct_breaks);
  const project = [...new Set(day.sessions.map((s) => (s.project_id ? input.projectNames.get(s.project_id) : undefined)).filter(Boolean))].join(" + ");
  const open = day.sessions.some((s) => s.out === null);
  const base = { date: day.date, stretches, project, worked: 0, diff: 0 };

  if (day.sessions.length > 0) {
    if (open) {
      return day.date < input.todayKey
        ? { ...base, status: "missing", note: "CHECK-OUT MISSING" }
        : { ...base, status: "pending", note: "" };
    }
    const worked = stretches.reduce((sum, s) => sum + (s.out! - s.in), 0);
    const raw = worked - day.standard_minutes;
    const note = day.on_leave ? `HALF DAY ${day.on_leave.name}`.toUpperCase() : (day.holiday ?? "").toUpperCase();
    return { ...base, status: "worked", note, worked, diff: Math.abs(raw) < input.minMinutes ? 0 : raw };
  }
  if (day.on_leave) return { ...base, status: "leave", note: day.on_leave.name.toUpperCase() };
  if (day.holiday) return { ...base, status: "holiday", note: day.holiday.toUpperCase() };
  if (day.is_week_off) return { ...base, status: "off", note: "" };
  if (day.absent && day.date < input.todayKey) return { ...base, status: "absent", note: "ABSENT" };
  return { ...base, status: "pending", note: "" };
}

export function timesheetTotals(days: TimesheetDay[]): TimesheetTotals {
  const count = (status: TimesheetDay["status"]) => days.filter((d) => d.status === status).length;
  const extra = days.reduce((s, d) => s + Math.max(0, d.diff), 0);
  const short = days.reduce((s, d) => s + Math.max(0, -d.diff), 0);
  return {
    present: count("worked"), absent: count("absent"), leave: count("leave"), toCheck: count("missing"),
    worked: days.reduce((s, d) => s + d.worked, 0), extra, short, net: extra - short,
  };
}

export const hoursText = (minutes: number) => `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;

export function signedText(minutes: number): string {
  if (minutes === 0) return "0m";
  const sign = minutes > 0 ? "+" : "-";
  const abs = Math.abs(minutes);
  return abs >= 60 ? `${sign}${Math.floor(abs / 60)}h ${String(abs % 60).padStart(2, "0")}m` : `${sign}${abs}m`;
}

const fill = (argb: string): ExcelJS.Fill => ({ type: "pattern", pattern: "solid", fgColor: { argb } });
const HEAD = fill("FF8EA9DB");
const LIGHT = fill("FFBDD7EE");
const PEACH = fill("FFF8CBAD");
const OFF = fill("FF00B050");
const ALERT = fill("FFFF0000");
const CHECK = fill("FFFFD966");
const EXTRA_COLOR = "FF00803C";
const SHORT_COLOR = "FFC00000";
const thin: Partial<ExcelJS.Border> = { style: "thin" };

function put(sheet: ExcelJS.Worksheet, row: number, col: number, value: ExcelJS.CellValue, style: { fill?: ExcelJS.Fill; bold?: boolean; color?: string } = {}) {
  const cell = sheet.getCell(row, col);
  cell.value = value;
  cell.border = { top: thin, left: thin, bottom: thin, right: thin };
  cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
  cell.font = { size: 10, bold: style.bold, color: style.color ? { argb: style.color } : undefined };
  if (style.fill) cell.fill = style.fill;
}

const utcDate = (date: string) => new Date(`${date}T00:00:00Z`);
const dayLabel = (date: string) => utcDate(date).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "2-digit", timeZone: "UTC" });
const weekdayLabel = (date: string) => utcDate(date).toLocaleDateString("en-GB", { weekday: "long", timeZone: "UTC" });

function writeEmployee(
  sheet: ExcelJS.Worksheet,
  person: EmployeeMonthSummary,
  days: TimesheetDay[],
  totals: TimesheetTotals,
  input: TimesheetInput,
  typeLabel: string
) {
  const clock = new Intl.DateTimeFormat("en-GB", { timeZone: input.config.timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const time = (minute: number) => clock.format(new Date(minute * 60000));
  const pairs = Math.max(3, ...days.map((d) => d.stretches.length));
  const totalCol = 3 + pairs * 3 + 1;
  const lastCol = totalCol + 1;

  sheet.columns = [
    { width: 11 }, { width: 11 }, { width: 22 },
    ...Array.from({ length: pairs }, () => [{ width: 8 }, { width: 9 }, { width: 7 }]).flat(),
    { width: 11 }, { width: 13 },
  ];
  sheet.pageSetup = { orientation: "landscape", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 };

  put(sheet, 1, 1, "Name", { fill: LIGHT, bold: true });
  put(sheet, 1, 2, person.full_name, { fill: LIGHT, bold: true });
  sheet.mergeCells(1, 2, 1, 3);
  put(sheet, 2, 1, "Code", { fill: LIGHT, bold: true });
  put(sheet, 2, 2, [person.employee_code, typeLabel, person.site_name].filter(Boolean).join("  |  "), { fill: LIGHT });
  sheet.mergeCells(2, 2, 2, 3);
  put(sheet, 1, 4, input.label, { bold: true });
  sheet.mergeCells(1, 4, 1, lastCol);
  put(sheet, 2, 4, `${days.length} days  |  ${totals.present} worked  |  ${totals.leave} leave  |  ${totals.absent} absent  |  ${totals.toCheck} to check`);
  sheet.mergeCells(2, 4, 2, lastCol);

  const headers = ["Date", "Day", "Project", ...Array.from({ length: pairs }, () => ["Check In", "Check Out", "Time"]).flat(), "Total Working Hours", "Extra / Short"];
  headers.forEach((h, i) => put(sheet, 3, i + 1, h, { fill: HEAD, bold: true }));
  sheet.getRow(3).height = 30;
  sheet.views = [{ state: "frozen", ySplit: 3 }];

  let row = 4;
  for (const d of days) {
    const off = d.status === "off" || d.status === "holiday";
    const base = off ? OFF : LIGHT;
    const sum = off ? OFF : PEACH;
    const flag = d.status === "absent" || d.status === "leave" ? ALERT : d.status === "missing" ? CHECK : base;
    put(sheet, row, 1, dayLabel(d.date), { fill: base });
    put(sheet, row, 2, weekdayLabel(d.date), { fill: base });
    put(sheet, row, 3, [d.note, d.project].filter(Boolean).join(" · "), { fill: flag });
    for (let p = 0; p < pairs; p++) {
      const s = d.stretches[p];
      put(sheet, row, 4 + p * 3, s ? time(s.in) : "", { fill: base });
      put(sheet, row, 5 + p * 3, s && s.out !== null ? time(s.out) : "", { fill: base });
      put(sheet, row, 6 + p * 3, s && s.out !== null ? hoursText(s.out - s.in) : "", { fill: sum });
    }
    put(sheet, row, totalCol, hoursText(d.worked), { fill: sum });
    put(sheet, row, lastCol, d.diff ? `(${signedText(d.diff)})` : "", { color: d.diff > 0 ? EXTRA_COLOR : SHORT_COLOR });
    row++;
  }

  const total = (label: string, value: string, style: { fill?: ExcelJS.Fill; color?: string } = {}) => {
    put(sheet, row, totalCol - 2, label, { fill: style.fill ?? LIGHT, bold: true });
    sheet.mergeCells(row, totalCol - 2, row, totalCol);
    put(sheet, row, lastCol, value, { bold: true, color: style.color });
    row++;
  };
  total("Total Worked Hours", hoursText(totals.worked));
  total("Total Extra Hours", `(${signedText(totals.extra)})`, { color: EXTRA_COLOR });
  total("Total Short Hours", `(${signedText(-totals.short)})`, { color: SHORT_COLOR });
  total("Net", `(${signedText(totals.net)})`, { color: totals.net < 0 ? SHORT_COLOR : EXTRA_COLOR });
}

export function buildTimesheetWorkbook(workbook: ExcelJS.Workbook, input: TimesheetInput) {
  const typeLabels = new Map(input.config.employment_types.map((t) => [t.code, t.label]));
  const typeOrder = new Map(input.config.employment_types.map((t, i) => [t.code, i]));
  const people = [...input.summaries].sort((a, b) =>
    (typeOrder.get(a.employment_type) ?? 99) - (typeOrder.get(b.employment_type) ?? 99) || a.full_name.localeCompare(b.full_name));

  const taken = new Set<string>();
  const summary = workbook.addWorksheet(uniqueSheetName("Summary", taken));
  const columns: [string, number][] = [
    ["Code", 12], ["Name", 28], ["Type", 14], ["Site", 20], ["Days Worked", 11], ["Leave", 8], ["Absent", 8],
    ["To Check", 9], ["Worked Hours", 13], ["Extra", 11], ["Short", 11], ["Net", 11],
  ];
  summary.columns = columns.map(([, width]) => ({ width }));
  put(summary, 1, 1, `${input.tenantName}  |  Monthly timesheet  |  ${input.label}`, { bold: true });
  summary.mergeCells(1, 1, 1, columns.length);
  const counted = input.minMinutes > 0 ? ` Differences under ${input.minMinutes} minutes are not counted.` : "";
  put(summary, 2, 1, `Extra / Short is worked time against standard hours; Net is Extra minus Short.${counted} Absent days and days with a missing check-out are listed, not counted as short.`);
  summary.mergeCells(2, 1, 2, columns.length);
  summary.getRow(2).height = 28;
  columns.forEach(([header], i) => put(summary, 3, i + 1, header, { fill: HEAD, bold: true }));
  summary.views = [{ state: "frozen", ySplit: 3 }];
  summary.pageSetup = { orientation: "landscape", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 };

  people.forEach((person, i) => {
    const days = person.days.map((d) => timesheetDay(d, input));
    const totals = timesheetTotals(days);
    const typeLabel = typeLabels.get(person.employment_type) ?? person.employment_type;
    const values = [
      person.employee_code ?? "", person.full_name, typeLabel, person.site_name ?? "", totals.present, totals.leave,
      totals.absent, totals.toCheck, hoursText(totals.worked), signedText(totals.extra), signedText(-totals.short), signedText(totals.net),
    ];
    values.forEach((v, c) => put(summary, 4 + i, c + 1, v));
    writeEmployee(workbook.addWorksheet(uniqueSheetName(person.full_name, taken)), person, days, totals, input, typeLabel);
  });
}
