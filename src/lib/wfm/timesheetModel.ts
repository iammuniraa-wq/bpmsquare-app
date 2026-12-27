import type { WfmConfig } from "@/lib/constants";
import type { EmployeeDayRecord, EmployeeMonthSummary } from "./monthlySummary";

// The monthly timesheet as data: every number and every printed string, worked out once. The Excel workbook
// (timesheetWorkbook.ts) and the on-screen Timesheets view both draw from these functions, so they show the same
// figures by construction. No ExcelJS here.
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

/** The workbook's order: employment type as the workspace lists them, then name. */
export function sortTimesheetPeople<T extends { employment_type: string; full_name: string }>(people: T[], config: Pick<WfmConfig, "employment_types">): T[] {
  const typeOrder = new Map(config.employment_types.map((t, i) => [t.code, i]));
  return [...people].sort((a, b) =>
    (typeOrder.get(a.employment_type) ?? 99) - (typeOrder.get(b.employment_type) ?? 99) || a.full_name.localeCompare(b.full_name));
}

export function typeLabelOf(code: string, config: Pick<WfmConfig, "employment_types">): string {
  return new Map(config.employment_types.map((t) => [t.code, t.label])).get(code) ?? code;
}

/** One row of the Summary sheet, as data. */
export type TimesheetListRow = {
  employee_id: string;
  employee_code: string;
  full_name: string;
  type_label: string;
  site_name: string;
  days_worked: number;
  leave: number;
  absent: number;
  to_check: number;
  worked: string;
  extra: string;
  short: string;
  net: string;
  /** Raw minutes, for colouring only; the strings above are what is printed. */
  net_minutes: number;
};

function listRowFrom(person: EmployeeMonthSummary, totals: TimesheetTotals, typeLabel: string): TimesheetListRow {
  return {
    employee_id: person.employee_id,
    employee_code: person.employee_code ?? "",
    full_name: person.full_name,
    type_label: typeLabel,
    site_name: person.site_name ?? "",
    days_worked: totals.present,
    leave: totals.leave,
    absent: totals.absent,
    to_check: totals.toCheck,
    worked: hoursText(totals.worked),
    extra: signedText(totals.extra),
    short: signedText(-totals.short),
    net: signedText(totals.net),
    net_minutes: totals.net,
  };
}

export function timesheetListRow(person: EmployeeMonthSummary, input: Pick<TimesheetInput, "config" | "projectNames" | "minMinutes" | "todayKey">): TimesheetListRow {
  const totals = timesheetTotals(person.days.map((d) => timesheetDay(d, input)));
  return listRowFrom(person, totals, typeLabelOf(person.employment_type, input.config));
}

/** The Summary sheet columns, in order, as printed. */
export function listRowCells(r: TimesheetListRow): (string | number)[] {
  return [r.employee_code, r.full_name, r.type_label, r.site_name, r.days_worked, r.leave, r.absent, r.to_check, r.worked, r.extra, r.short, r.net];
}

export type TimesheetViewDay = {
  date: string;
  /** "02 Nov 26" */
  day_label: string;
  /** "Monday" */
  weekday: string;
  status: TimesheetDay["status"];
  note: string;
  project: string;
  /** Note and project joined, as the workbook prints them in its Project column. */
  remark: string;
  stretches: { in: string; out: string; time: string }[];
  worked: string;
  /** "(+1h 10m)" or "" when there is no difference. */
  diff_text: string;
  diff: number;
};

export type TimesheetPersonView = {
  employee_id: string;
  employee_code: string | null;
  full_name: string;
  type_label: string;
  site_name: string | null;
  /** "EMP-1  |  Employee  |  Office" */
  code_line: string;
  /** "30 days  |  22 worked  |  1 leave  |  0 absent  |  1 to check" */
  counts_line: string;
  /** Number of in/out/time column groups: at least 3, more when a day has more stretches. */
  pairs: number;
  days: TimesheetViewDay[];
  totals: { worked: string; extra: string; short: string; net: string; net_minutes: number };
  list_row: TimesheetListRow;
};

const utcDate = (date: string) => new Date(`${date}T00:00:00Z`);
const dayLabel = (date: string) => utcDate(date).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "2-digit", timeZone: "UTC" });
const weekdayLabel = (date: string) => utcDate(date).toLocaleDateString("en-GB", { weekday: "long", timeZone: "UTC" });

export function timesheetPersonView(person: EmployeeMonthSummary, input: Pick<TimesheetInput, "config" | "projectNames" | "minMinutes" | "todayKey">): TimesheetPersonView {
  const clock = new Intl.DateTimeFormat("en-GB", { timeZone: input.config.timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const time = (minute: number) => clock.format(new Date(minute * 60000));
  const days = person.days.map((d) => timesheetDay(d, input));
  const totals = timesheetTotals(days);
  const typeLabel = typeLabelOf(person.employment_type, input.config);
  return {
    employee_id: person.employee_id,
    employee_code: person.employee_code,
    full_name: person.full_name,
    type_label: typeLabel,
    site_name: person.site_name,
    code_line: [person.employee_code, typeLabel, person.site_name].filter(Boolean).join("  |  "),
    counts_line: `${days.length} days  |  ${totals.present} worked  |  ${totals.leave} leave  |  ${totals.absent} absent  |  ${totals.toCheck} to check`,
    pairs: Math.max(3, ...days.map((d) => d.stretches.length)),
    days: days.map((d) => ({
      date: d.date,
      day_label: dayLabel(d.date),
      weekday: weekdayLabel(d.date),
      status: d.status,
      note: d.note,
      project: d.project,
      remark: [d.note, d.project].filter(Boolean).join(" · "),
      stretches: d.stretches.map((s) => ({
        in: time(s.in),
        out: s.out !== null ? time(s.out) : "",
        time: s.out !== null ? hoursText(s.out - s.in) : "",
      })),
      worked: hoursText(d.worked),
      diff_text: d.diff ? `(${signedText(d.diff)})` : "",
      diff: d.diff,
    })),
    totals: {
      worked: hoursText(totals.worked),
      extra: `(${signedText(totals.extra)})`,
      short: `(${signedText(-totals.short)})`,
      net: `(${signedText(totals.net)})`,
      net_minutes: totals.net,
    },
    list_row: listRowFrom(person, totals, typeLabel),
  };
}
