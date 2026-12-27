import "server-only";

import { createAdminSupabase } from "@/lib/supabase-server";
import { trace } from "@/lib/trace";
import { getWfmConfig, dateKeyInTz } from "./server";
import { makeShiftResolver, type RosterLike, type ShiftLike } from "./effectiveShift";
import { computeDayHours, shiftDayKey, workSessions, overnightTail, type BreakSegment, type WorkSession } from "./hours";
import { isSessionStart, type PresenceKind } from "./types";
import { paidWithinMonthlyAllowance } from "./leaveRules";
import { isSecondSaturday } from "./saturdayRule";
import { leaveRuleFor, rulesFor } from "./typeRules";
import { leaveEntryAfterAllowance, weekOffForDay } from "./summaryDayRules";
import { otCountedMinutes, standardMinutesForDay } from "./reportRules";
import { clipDatesToValidity, inRangeOrFilter, isEmployeeInRange, isObsolete, obsoleteLabel } from "./obsolete";

import { readAllPages } from "@/lib/pagedRead";
import { reportExcludedIds } from "./reportExclusion";
// Shared per-employee-per-month aggregation — the one place the "rules
// engine" (§6) actually runs across a whole month, used by BOTH the
// employee's own timesheet (/wfm-app/timesheet) and the admin monthly
// summary + CA Excel export. Built once here rather than duplicated,
// per the same day/late/absent/leave/holiday logic already proven in
// getWfmLiveBoardSnapshot (today-only) -- this generalizes it to a
// full month and adds the monthly aggregates (half-day deductions,
// night-shift cost, leave/holiday counts) that a single day can't show.

export type EmployeeDayRecord = {
  date: string; // YYYY-MM-DD, shift-day
  first_in: string | null;
  last_out: string | null;
  /** Each check-in→check-out stretch of the day. More than one whenever the
   * employee left and came back; hours are the SUM of these, never
   * last_out − first_in (which would bill the gap between them). */
  sessions: WorkSession[];
  /** Every break the employee actually booked that day, in order — the
   * detail behind break_minutes, for the detailed daily timesheet. */
  breaks: BreakSegment[];
  gross_minutes: number;
  break_minutes: number;
  net_minutes: number;
  late: boolean;
  absent: boolean;
  incomplete: boolean; // a past day with a check-in but no check-out
  on_leave: { name: string; category: string; half_day: boolean } | null;
  holiday: string | null;
  is_night_shift: boolean;
  night_allowance_amount: number;
  is_week_off: boolean;
  punches: number;
  /** APPROVED overtime minutes attributed to this day (exact, unrounded).
   * An OT stretch that ran past midnight counts wholly on the day it
   * started -- wfm_ot_sessions.ot_date, not the punch-out's calendar day. */
  ot_minutes: number;
  /** The part of ot_minutes that counts toward pay: all of it, unless the day
   *  is below the workspace's ot_min_minutes, in which case 0. Every total and
   *  amount is built from THIS, never from ot_minutes. */
  ot_counted_minutes: number;
  /** Approved OT that day, but under the minimum -- shown, not counted. */
  ot_below_minimum: boolean;
  /** Standard hours for the day, in minutes: the shift length on a day the
   *  person was expected to work, else 0 (see standardMinutesForDay). */
  standard_minutes: number;
  /** Worked (net or gross per deduct_breaks) minus standard, negative allowed. */
  actual_minutes: number;
  /** Submitted but not yet approved -- shown to supervisors so a pending
   * block is visible, never added to payable totals. */
  ot_pending_minutes: number;
  /** The individual OT stretches, with their clock times, so a timeline can
   * draw them where they actually happened. `status` drives the pending
   * (faded) rendering. */
  ot_segments: { start: string; end: string; minutes: number; status: string }[];
};

export type EmployeeMonthSummary = {
  employee_id: string;
  employee_code: string | null;
  /** "Name (obsolete)" for an obsolete employee, so reports and history say so. */
  full_name: string;
  /** Made obsolete (inactive + valid_to): `days` stops at valid_to. */
  obsolete?: boolean;
  /** Tenant-configured employment-type code (WfmConfig.employment_types). */
  employment_type: string;
  shift_name: string | null;
  site_id: string | null;
  site_name: string | null;
  days: EmployeeDayRecord[];
  totals: {
    days_present: number;
    absent_days: number;
    working_minutes: number; // net or gross per config.deduct_breaks
    late_marks: number;
    half_day_deductions: number;
    /** Paid/unpaid leave counted in DAYS, a half-day leave contributing 0.5 --
     * consistent with getLeaveBalance's own half-day handling. */
    paid_leave_days: number;
    unpaid_leave_days: number;
    holiday_days: number;
    night_shifts: number;
    night_allowance_total: number;
    incomplete_days: number;
    /** Approved OT for the month that COUNTS, exact minutes -- the payable
     * figure. Days under ot_min_minutes contribute 0 here. */
    ot_minutes: number;
    /** ot_minutes priced at the tenant's flat ot_rate_per_hour. Exact
     * pro-rata (minutes/60 * rate), no rounding up to whole hours. */
    ot_amount: number;
    /** Approved OT on days under the minimum: shown, never paid. 0 when the
     * workspace sets no minimum. */
    ot_not_counted_minutes: number;
    ot_pending_minutes: number;
    /** Sum of the days' standard minutes (see standardMinutesForDay). */
    standard_minutes: number;
    /** working_minutes - standard_minutes; negative when under standard. */
    actual_minutes: number;
  };
};

// PostgREST caps a single .select() at its configured max rows (1000 by
// default on Supabase) -- a real, previously-fixed bug class in this
// codebase (business-ref generation hit the same wall, PROJECT.md's 2026-08-04
// review). With ~80 employees x several punches/day, one calendar month's
// presence events cross that cap only a few days in, and because the query
// is ordered oldest-first, it is the MOST RECENT events -- today's -- that
// silently fall off, not the oldest. That is exactly what a BIM supervisor
// reported 2026-09-08: every day up to a few days ago showed real punches,
// today showed everyone "Absent" tenant-wide, and the Live Board (which only
// queries a rolling 36h window, nowhere near the cap) was unaffected. Fixed
// by paginating instead of trusting one .select() to return everything.
const PRESENCE_EVENTS_PAGE_SIZE = 1000;
/** Up to this many ids, roster/OT/leave are read for those employees only (see buildSummaries). */
export const SCOPED_READ_MAX_IDS = 50;
const PRESENCE_EVENTS_MAX = 200_000;

async function fetchAllPresenceEvents(
  admin: ReturnType<typeof createAdminSupabase>,
  tenantId: string,
  employeeIds: string[],
  gteIso: string,
  ltIso: string
): Promise<{ employee_id: string; kind: string; ts: string }[]> {
  type Row = { employee_id: string; kind: string; ts: string };
  // `id` breaks ties between punches in the same second, so parallel pages
  // can neither repeat nor skip a row at a page boundary.
  const page = (lo: number, withCount = false) => admin
    .from("wfm_presence_events")
    .select("employee_id, kind, ts", withCount ? { count: "exact" } : undefined)
    .eq("tenant_id", tenantId)
    .in("employee_id", employeeIds)
    .is("superseded_by", null)
    .gte("ts", gteIso)
    .lt("ts", ltIso)
    .order("ts", { ascending: true })
    .order("id", { ascending: true })
    .range(lo, lo + PRESENCE_EVENTS_PAGE_SIZE - 1);

  const all: Row[] = [];
  const first = await page(0, true);
  if (first.error) {
    console.error("monthly summary: presence events page failed:", first.error.message);
    return all;
  }
  all.push(...((first.data ?? []) as Row[]));
  if (all.length < PRESENCE_EVENTS_PAGE_SIZE) return all;

  // A month was about 15 pages read one after another (2026-12-27). With the
  // count known, the rest are read four at a time.
  const total = typeof first.count === "number" ? first.count : null;
  if (total !== null && total > PRESENCE_EVENTS_MAX) {
    throw new Error(
      `presence events exceeded ${PRESENCE_EVENTS_MAX} rows (tenant ${tenantId}, ${gteIso}..${ltIso}, ${employeeIds.length} employees, count ${total})`
    );
  }
  let from = PRESENCE_EVENTS_PAGE_SIZE;
  if (total !== null) {
    const offsets: number[] = [];
    for (let lo = PRESENCE_EVENTS_PAGE_SIZE; lo < total; lo += PRESENCE_EVENTS_PAGE_SIZE) offsets.push(lo);
    let lastFull = true;
    for (let i = 0; i < offsets.length; i += 4) {
      const results = await Promise.all(offsets.slice(i, i + 4).map((lo) => page(lo)));
      for (const r of results) {
        if (r.error) {
          console.error("monthly summary: presence events page failed:", r.error.message);
          return all;
        }
        const rows = (r.data ?? []) as Row[];
        all.push(...rows);
        lastFull = rows.length === PRESENCE_EVENTS_PAGE_SIZE;
      }
    }
    // Punches booked after the count was taken land past the last page; the
    // sequential loop below picks them up.
    if (offsets.length > 0 && !lastFull) return all;
    from = PRESENCE_EVENTS_PAGE_SIZE * (offsets.length + 1);
  }
  for (;;) {
    const { data, error } = await page(from);
    if (error) {
      console.error("monthly summary: presence events page failed:", error.message);
      break;
    }
    const chunk = (data ?? []) as Row[];
    all.push(...chunk);
    // A hard stop, not a tuning knob. The whole table was 5,305 rows on
    // 2026-09-23, so anything approaching this bound means the loop is not
    // advancing -- and a THROW is diagnosable where an OOM kill is not:
    // Vercel ships logs asynchronously, so a SIGKILL'd instance loses its
    // whole log buffer and tells us nothing.
    if (all.length > PRESENCE_EVENTS_MAX) {
      throw new Error(
        `presence events exceeded ${PRESENCE_EVENTS_MAX} rows (tenant ${tenantId}, ${gteIso}..${ltIso}, ${employeeIds.length} employees) -- pagination is not terminating`
      );
    }
    if (chunk.length < PRESENCE_EVENTS_PAGE_SIZE) break;
    from += PRESENCE_EVENTS_PAGE_SIZE;
  }
  return all;
}

export function daysInMonth(yearMonth: string): string[] {
  const [y, m] = yearMonth.split("-").map(Number);
  const count = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: count }, (_, i) => `${yearMonth}-${String(i + 1).padStart(2, "0")}`);
}

// A custom-range report (owner decision 2026-09-09, "full in export for
// custom dates") is capped generously above a calendar quarter -- long
// enough for any real payroll cycle, short enough that a typo'd year can't
// silently ask for a decade of presence events.
export const MAX_RANGE_DAYS = 93;

export function dateRangeArray(from: string, to: string): string[] | null {
  const start = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  if (isNaN(start.getTime()) || isNaN(end.getTime()) || end < start) return null;
  const out: string[] = [];
  for (let d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    out.push(d.toISOString().slice(0, 10));
    if (out.length > MAX_RANGE_DAYS) return null;
  }
  return out;
}

/** First/last day of the calendar month `dateKey` falls in -- used to widen
 *  the leave-records fetch beyond a custom range's own bounds (see its call
 *  site) so the monthly paid-leave-allowance rule always sees a day's
 *  WHOLE month, never just the slice a partial range happens to cover. */
function monthBounds(dateKey: string): [string, string] {
  const [y, m] = dateKey.slice(0, 7).split("-").map(Number);
  return [`${dateKey.slice(0, 7)}-01`, `${dateKey.slice(0, 7)}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`];
}

// Same memoisation as hours.ts: these ran once per employee-day inside
// buildRows. Keyed by IANA timezone, so nothing tenant-scoped is retained
// across requests (MULTI_TENANT_GUARDRAILS.md, "For any caching you add").
const lateFormatters = new Map<string, Intl.DateTimeFormat>();
function hhmmIn(timezone: string): Intl.DateTimeFormat {
  let f = lateFormatters.get(timezone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hour12: false });
    lateFormatters.set(timezone, f);
  }
  return f;
}

const weekdayFormatters = new Map<string, Intl.DateTimeFormat>();
function weekdayIndex(dateKey: string, timezone: string): number {
  const noon = new Date(`${dateKey}T12:00:00Z`); // safely mid-day, no DST/offset edge case
  let wf = weekdayFormatters.get(timezone);
  if (!wf) {
    wf = new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "short" });
    weekdayFormatters.set(timezone, wf);
  }
  const name = wf.format(noon);
  return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(name);
}

/**
 * Per-employee, per-day rules-engine pass for one calendar month. Pass
 * `employeeIds` to scope to specific employees (e.g. the calling
 * employee's own timesheet); omit for every active employee (the admin
 * monthly summary). Obsolete employees are included for the days up to and
 * including their valid_to (see ./obsolete).
 */
/**
 * `opts.includeExcluded`: keep people marked "Leave out of attendance reports". Only for a person's OWN view (My
 * Details, "My timesheet") and a single record page; every report leaves them out (reportExclusion.ts).
 */
export type SummaryOpts = { includeExcluded?: boolean };

export async function getMonthlySummary(
  tenantId: string,
  yearMonth: string,
  employeeIds?: string[],
  opts: SummaryOpts = {}
): Promise<EmployeeMonthSummary[]> {
  return buildSummaries(tenantId, daysInMonth(yearMonth), employeeIds, opts);
}

/**
 * Same rules-engine pass, over an arbitrary inclusive date range instead of
 * a calendar month (owner decision 2026-09-09: a custom-range report for the
 * export, capped at MAX_RANGE_DAYS). Returns null for an invalid or
 * too-long range rather than throwing, since both come straight from a
 * request's own query params.
 */
export async function getSummaryForRange(
  tenantId: string,
  from: string,
  to: string,
  employeeIds?: string[],
  opts: SummaryOpts = {}
): Promise<EmployeeMonthSummary[] | null> {
  const dates = dateRangeArray(from, to);
  if (!dates) return null;
  return buildSummaries(tenantId, dates, employeeIds, opts);
}

async function buildSummaries(
  tenantId: string,
  dates: string[],
  employeeIds?: string[],
  opts: SummaryOpts = {}
): Promise<EmployeeMonthSummary[]> {
  const admin = createAdminSupabase();
  const tr = trace("getMonthlySummary");
  tr.stage("getWfmConfig");
  const config = await getWfmConfig(admin, tenantId);
  const todayKey = dateKeyInTz(new Date(), config.timezone);

  const employeeQuery = readAllPages((lo, hi) => {
    let q = admin
      .from("employees")
      .select("id, employee_code, first_name, last_name, employment_type, shift_id, site_id, status, valid_to")
      .eq("tenant_id", tenantId)
      // Active employees, plus obsolete ones whose valid_to falls on or after
      // the first day of this report; their later days are clipped below.
      .or(inRangeOrFilter(dates[0]));
    // `undefined` is the ONLY "unrestricted" signal. An empty array means
    // "this scoped caller may see nobody" -- it must yield zero rows, never
    // fall through to the whole tenant. (A zero-scope supervisor -- one with
    // wfm_role=supervisor but no assigned site -- passes scope.employeeIds
    // = [] here; the `&& length > 0` guard was leaking every employee's
    // hours/pay to them via the summary + Excel export. Matches
    // getWfmLiveBoardSnapshot's `if (employeeIds)` at server.ts.)
    if (employeeIds) q = q.in("id", employeeIds);
    return q.order("id", { ascending: true }).range(lo, hi);
  });

  // A small scoped run (one employee's own timesheet, a page of the
  // timesheets view) used to read roster, OT and leave for the whole tenant.
  // Every rule below is per employee, so narrowing these reads changes no
  // figure. Past 50 ids the URL grows long and the saving shrinks, so a big
  // scope keeps the tenant-wide read.
  const narrow = employeeIds && employeeIds.length <= SCOPED_READ_MAX_IDS ? employeeIds : null;

  tr.stage("batchQueries");
  const [{ data: employees }, { data: sites }, { data: shifts }, { data: holidays }, { data: leaves }, { data: otRows }, { data: rosterRows }, excluded] = await Promise.all([
    employeeQuery,
    admin.from("wfm_sites").select("id, name").eq("tenant_id", tenantId),
    admin.from("wfm_shifts").select("*").eq("tenant_id", tenantId),
    admin.from("wfm_holidays").select("date, name, applies_to").eq("tenant_id", tenantId)
      .gte("date", dates[0]).lte("date", dates[dates.length - 1]),
    // Widened to the WHOLE calendar month(s) the range touches, not just the
    // range's own bounds -- a custom range that only covers part of a month
    // (e.g. the 1st-15th) still needs every leave day in that full month
    // loaded, or the paid-days-per-month allowance below undercounts and
    // wrongly calls a day "still paid" that the full month would not.
    readAllPages((lo, hi) => {
      let q = admin.from("wfm_leave_records")
        .select("employee_id, leave_type_id, date_from, date_to, half_day, wfm_leave_types(name, category)")
        .eq("tenant_id", tenantId)
        .lte("date_from", monthBounds(dates[dates.length - 1])[1])
        .gte("date_to", monthBounds(dates[0])[0]);
      if (narrow) q = q.in("employee_id", narrow);
      return q.order("id", { ascending: true }).range(lo, hi);
    }),
    // OT is read from its own session rows (not re-derived from events):
    // each row already carries the day it started on, so an all-night
    // stretch stays one payable block instead of splitting at midnight.
    readAllPages((lo, hi) => {
      let q = admin.from("wfm_ot_sessions")
        .select("employee_id, ot_date, minutes, status, started_at, ended_at")
        .eq("tenant_id", tenantId)
        .gte("ot_date", dates[0])
        .lte("ot_date", dates[dates.length - 1]);
      if (narrow) q = q.in("employee_id", narrow);
      return q.order("id", { ascending: true }).range(lo, hi);
    }),
    // Roster overrides the standing shift for the dates it covers. Read here
    // for the first time by any rules path -- without it, someone rostered
    // onto nights is measured against their day shift and marked late every
    // single night.
    readAllPages((lo, hi) => {
      let q = admin.from("wfm_roster_assignments")
        .select("employee_id, date, shift_id, is_day_off")
        .eq("tenant_id", tenantId)
        .gte("date", dates[0])
        .lte("date", dates[dates.length - 1]);
      if (narrow) q = q.in("employee_id", narrow);
      return q.order("id", { ascending: true }).range(lo, hi);
    }),
    opts.includeExcluded ? Promise.resolve(new Set<string>()) : reportExcludedIds(admin, tenantId),
  ]);

  const rangeFrom = dates[0];
  const rangeTo = dates[dates.length - 1];
  const employeeRows = (employees ?? []).filter((e) => isEmployeeInRange(e, rangeFrom, rangeTo) && !excluded.has(e.id as string));
  if (employeeRows.length === 0) return [];

  const shiftById = new Map((shifts ?? []).map((s) => [s.id, s]));
  const resolveShift = makeShiftResolver(
    (rosterRows ?? []) as RosterLike[],
    shiftById as Map<string, ShiftLike>,
    new Map(employeeRows.map((e) => [e.id as string, (e.shift_id as string | null) ?? null]))
  );
  const siteById = new Map((sites ?? []).map((s) => [s.id, s.name as string]));

  // Fetch presence events with 24h padding on each side of the month so
  // night-shift boundary days (last day of prev month, first of next) can
  // still resolve to their correct shift-day.
  const windowStart = new Date(`${dates[0]}T00:00:00Z`);
  windowStart.setUTCDate(windowStart.getUTCDate() - 1);
  const windowEnd = new Date(`${dates[dates.length - 1]}T00:00:00Z`);
  windowEnd.setUTCDate(windowEnd.getUTCDate() + 2);

  tr.stage(`fetchAllPresenceEvents(${employeeRows.length} employees, ${dates.length} dates)`);
  const events = await fetchAllPresenceEvents(admin, tenantId, employeeRows.map((e) => e.id as string), windowStart.toISOString(), windowEnd.toISOString());

  const eventsByEmp = new Map<string, { kind: PresenceKind; ts: string }[]>();
  for (const e of events ?? []) {
    const key = e.employee_id as string;
    if (!eventsByEmp.has(key)) eventsByEmp.set(key, []);
    eventsByEmp.get(key)!.push({ kind: e.kind as PresenceKind, ts: e.ts as string });
  }

  const leaveByEmpDay = new Map<string, { name: string; category: string; half_day: boolean }>();
  // Per employee, type and month: the leave days in date order, so the
  // paid-days-per-month rule (0109) can decide which of them are still paid.
  const leaveDaysByEmpTypeMonth = new Map<string, { date: string; half_day: boolean }[]>();
  for (const l of leaves ?? []) {
    const type = Array.isArray(l.wfm_leave_types) ? l.wfm_leave_types[0] : l.wfm_leave_types;
    let d = l.date_from;
    let guard = 0;
    while (d <= l.date_to) {
      // Same reasoning as the presence cap: bound it and throw, so a bad
      // span names itself instead of silently filling the heap. 400 is well
      // past any real leave record (the longest in the table is under 90
      // days) and far short of anything that costs memory.
      if (++guard > 400) {
        throw new Error(
          `leave record for employee ${l.employee_id} spans more than 400 days (${l.date_from}..${l.date_to}) -- refusing to expand`
        );
      }
      leaveByEmpDay.set(`${l.employee_id}|${d}`, {
        name: (type?.name as string) ?? "Leave",
        category: (type?.category as string) ?? "paid",
        half_day: l.half_day,
      });
      const k = `${l.employee_id}|${l.leave_type_id}|${d.slice(0, 7)}`;
      (leaveDaysByEmpTypeMonth.get(k) ?? leaveDaysByEmpTypeMonth.set(k, []).get(k)!).push({ date: d, half_day: l.half_day });
      const next = new Date(d + "T00:00:00Z");
      next.setUTCDate(next.getUTCDate() + 1);
      d = next.toISOString().slice(0, 10);
    }
  }
  // Sick paid for one day a month (BIM): beyond a type's paid allowance in a
  // month, a paid-category day counts as UNPAID in the totals and the
  // export. The day still shows the type's name, with the reason appended.
  // The allowance is resolved per employee and per DAY (rules by employment
  // type start on their effective_from date), so a month that straddles that
  // date splits: earlier days keep the leave type's own rule.
  tr.stage(`paidAllowanceByType (leaveDays=${leaveDaysByEmpTypeMonth.size})`);
  const leaveTypeInfo = await leaveTypeRuleInfo(admin, tenantId);
  const typeLabelOf = new Map(config.employment_types.map((t) => [t.code, t.label]));
  const empTypeById = new Map(employeeRows.map((e) => [e.id as string, (e.employment_type as string | null) ?? null]));
  for (const [k, days] of leaveDaysByEmpTypeMonth) {
    const [empId, typeId] = k.split("|");
    const info = leaveTypeInfo.get(typeId);
    if (!info) continue;
    const empType = empTypeById.get(empId) ?? null;
    const typeLabel = (empType && typeLabelOf.get(empType)) || empType || "";
    // At most two groups: days under the workspace rule, days under the type's.
    const groups = new Map<string, { rule: ReturnType<typeof leaveRuleFor>; days: { date: string; half_day: boolean }[] }>();
    for (const day of days) {
      const rule = leaveRuleFor(empType, { id: typeId, ...info }, config, day.date);
      const g = groups.get(rule.source) ?? { rule, days: [] };
      g.days.push(day);
      groups.set(rule.source, g);
    }
    for (const { rule, days: groupDays } of groups.values()) {
      if (rule.paid_days_per_month === null) continue;
      const paid = paidWithinMonthlyAllowance(rule.paid_days_per_month, groupDays);
      for (const day of groupDays) {
        const key = `${empId}|${day.date}`;
        const entry = leaveByEmpDay.get(key);
        if (entry) leaveByEmpDay.set(key, leaveEntryAfterAllowance(entry, rule, typeLabel, paid.get(day.date)));
      }
    }
  }

  // employee|date -> { approved, pending } minutes
  const otByEmpDay = new Map<string, {
    approved: number; pending: number;
    segments: { start: string; end: string; minutes: number; status: string }[];
  }>();
  for (const o of otRows ?? []) {
    const key = `${o.employee_id}|${o.ot_date}`;
    const cur = otByEmpDay.get(key) ?? { approved: 0, pending: 0, segments: [] };
    if (o.status === "approved") cur.approved += o.minutes as number;
    else if (o.status === "pending") cur.pending += o.minutes as number;
    // Rejected OT keeps its segment (so the employee can see it was
    // rejected) but contributes to neither total.
    cur.segments.push({
      start: o.started_at as string,
      end: o.ended_at as string,
      minutes: o.minutes as number,
      status: o.status as string,
    });
    otByEmpDay.set(key, cur);
  }

  const weekdayCache = new Map<string, number>();
  const weekdayOf = (d: string) => {
    if (!weekdayCache.has(d)) weekdayCache.set(d, weekdayIndex(d, config.timezone));
    return weekdayCache.get(d)!;
  };

  tr.stage("buildRows");
  const built = employeeRows.map((emp) => {
    const allEvents = eventsByEmp.get(emp.id) ?? [];
    // Standing shift is still what buckets events into shift-days: a day's
    // events have to be assigned to a day BEFORE that day's roster can be
    // looked up, so using the rostered shift here would be circular.
    const shift = emp.shift_id ? shiftById.get(emp.shift_id) : null;

    // Bucket this employee's events by shift-day ONCE. The previous form
    // re-filtered every event for every date, so shiftDayKey ran
    // employees x dates x events times -- ~139,000 calls for BIM's 84
    // employees over 30 days, each one building two ICU formatters. That,
    // not any query, is what killed the instance on 2026-09-23.
    const eventsByDay = new Map<string, typeof allEvents>();
    for (const e of allEvents) {
      const key = shiftDayKey(new Date(e.ts), config.timezone, shift);
      const bucket = eventsByDay.get(key);
      if (bucket) bucket.push(e);
      else eventsByDay.set(key, [e]);
    }

    // An obsolete employee counts up to and including valid_to; later days
    // are dropped, so they add no absences and never show on a later day.
    const days: EmployeeDayRecord[] = clipDatesToValidity(dates, emp).map((date) => {
      const effective = resolveShift(emp.id as string, date);
      const dayShift = effective.shift;
      const dayEvents = eventsByDay.get(date) ?? [];
      // Work that runs past midnight closes in the NEXT day's bucket, so the
      // closing punch is pulled back here -- otherwise both days total zero
      // and the hours are simply lost (see overnightCloser).
      const tail = overnightTail(dayEvents, allEvents);
      const evs = tail.length > 0 ? [...dayEvents, ...tail] : dayEvents;
      const endRef = evs.length > 0 ? new Date(evs[evs.length - 1].ts) : new Date(`${date}T00:00:00Z`);
      const hours = computeDayHours(evs, endRef);
      const sessions = workSessions(evs, endRef);
      const breaks = sessions.flatMap((s) => s.breaks);
      const firstIn = dayEvents.find((e) => isSessionStart(e.kind)) ?? null;
      // Taken from the SESSIONS, not from the raw event list.
      //
      // A check-out that closes a session opened on an earlier day lands in
      // this day's bucket (its own timestamp is today), and overnightTail
      // copies it back to the opening day without removing it from here. A
      // reversed scan of the raw events then finds that orphan and reports it
      // as today's last out -- which is how the board came to show a check-in
      // at 11:31 against a check-out at 09:30 (reported 2026-09-04).
      //
      // workSessions already ignores a closing punch with no session open, so
      // the last CLOSED session's out is the only honest answer: the overnight
      // tail is still included (a night shift closing 00:34 reports 00:34,
      // matching Session Times and Total Worked), and an orphan is not.
      const lastOut = [...sessions].reverse().find((s) => s.out !== null)?.out ?? null;

      const onLeave = leaveByEmpDay.get(`${emp.id}|${date}`) ?? null;
      const holiday = (holidays ?? []).find(
        (h) => h.date === date && (h.applies_to === "all" || h.applies_to === emp.employment_type)
      );
      // The `|| isSecondSaturday` half is defense-in-depth, not the primary
      // mechanism: the Saturday rule's generator (saturdayRosterServer.ts)
      // writes a real wfm_holidays row for the 2nd Saturday ahead of time,
      // which the `holiday` lookup above already catches on its own. This
      // covers the month it hasn't run yet (a missed cron, or the rule was
      // just switched on) -- a live date check, same rationale as the punch
      // route's own 2nd-Saturday gate, so absence/lateness can't be judged
      // against a shift nobody was expected to work just because a row is late.
      const isWeekOff = weekOffForDay({
        weekOffDays: rulesFor(emp.employment_type, config, date).week_off_days,
        weekday: weekdayOf(date),
        secondSaturday: config.saturday_rule.enabled && isSecondSaturday(date, config.timezone),
      });

      let late = false;
      let absent = false;
      if (dayShift && !effective.isDayOff && !onLeave && !holiday && !isWeekOff) {
        // Compare local wall-clock time-of-day strings (minutes-of-day)
        // rather than doing UTC offset arithmetic -- avoids DST/offset
        // edge cases entirely.
        // A field or trip start has no fixed start time to be late against (the punch route sends no late alert for
        // one either), so it counts as present and is never a late mark.
        if (firstIn && firstIn.kind !== "check_in") {
          late = false;
        } else if (firstIn) {
          const inLocal = hhmmIn(config.timezone).format(new Date(firstIn.ts));
          const [gh, gm] = dayShift.start_time.slice(0, 5).split(":").map(Number);
          const graceMinutesOfDay = gh * 60 + gm + dayShift.grace_minutes;
          const [ih, im] = inLocal.split(":").map(Number);
          late = ih * 60 + im > graceMinutesOfDay;
        } else if (date < todayKey) {
          absent = true;
        } else if (date === todayKey) {
          const nowLocal = hhmmIn(config.timezone).format(new Date());
          const [gh, gm] = dayShift.start_time.slice(0, 5).split(":").map(Number);
          const graceMinutesOfDay = gh * 60 + gm + dayShift.grace_minutes;
          const [nh, nm] = nowLocal.split(":").map(Number);
          absent = nh * 60 + nm > graceMinutesOfDay;
        }
      }

      const incomplete = hours.open && date < todayKey;

      const otApproved = otByEmpDay.get(`${emp.id}|${date}`)?.approved ?? 0;
      const otCounted = otCountedMinutes(otApproved, config.ot_min_minutes ?? 0);
      const standard = standardMinutesForDay({
        shift: dayShift ?? null,
        dayOff: effective.isDayOff,
        weekOff: isWeekOff,
        holiday: !!holiday,
        leave: onLeave,
        date,
        todayKey,
        punches: dayEvents.length,
        weekday: weekdayOf(date),
        standardHours: config.standard_hours,
      });

      return {
        date,
        first_in: firstIn?.ts ?? null,
        last_out: lastOut,
        sessions,
        breaks,
        gross_minutes: hours.gross_minutes,
        break_minutes: hours.break_minutes,
        net_minutes: hours.net_minutes,
        late,
        absent,
        incomplete,
        on_leave: onLeave,
        holiday: holiday?.name ?? null,
        is_night_shift: dayShift?.is_night_shift ?? false,
        night_allowance_amount: dayShift?.night_allowance_amount ?? 0,
        is_week_off: isWeekOff || effective.isDayOff,
        punches: dayEvents.length,
        ot_minutes: otApproved,
        ot_counted_minutes: otCounted,
        ot_below_minimum: otApproved > 0 && otCounted === 0,
        standard_minutes: standard,
        actual_minutes: (config.deduct_breaks ? hours.net_minutes : hours.gross_minutes) - standard,
        ot_pending_minutes: otByEmpDay.get(`${emp.id}|${date}`)?.pending ?? 0,
        ot_segments: otByEmpDay.get(`${emp.id}|${date}`)?.segments ?? [],
      };
    });

    const workingDays = days.filter((d) => !d.incomplete);
    const lateMarks = days.filter((d) => d.late).length;
    // Counted OT only: a day under the workspace minimum is shown, never paid.
    const otTotal = days.reduce((s2, d) => s2 + d.ot_counted_minutes, 0);
    const otNotCounted = days.reduce((s2, d) => s2 + (d.ot_minutes - d.ot_counted_minutes), 0);
    const workingTotal = workingDays.reduce((s, d) => s + (config.deduct_breaks ? d.net_minutes : d.gross_minutes), 0);
    const standardTotal = days.reduce((s, d) => s + d.standard_minutes, 0);

    return {
      employee_id: emp.id,
      employee_code: emp.employee_code,
      full_name: obsoleteLabel([emp.first_name, emp.last_name].filter(Boolean).join(" "), emp),
      obsolete: isObsolete(emp),
      employment_type: emp.employment_type,
      shift_name: shift?.name ?? null,
      site_id: emp.site_id ?? null,
      site_name: emp.site_id ? (siteById.get(emp.site_id) ?? null) : null,
      days,
      totals: {
        days_present: days.filter((d) => d.punches > 0).length,
        absent_days: days.filter((d) => d.absent).length,
        working_minutes: workingTotal,
        late_marks: lateMarks,
        half_day_deductions: Math.floor(lateMarks / Math.max(1, config.late_marks_per_half_day)),
        // A half-day leave counts as 0.5 -- same rule getLeaveBalance applies,
        // so the summary's leave-day counts agree with the balance figures.
        paid_leave_days: days.reduce((s, d) => s + (d.on_leave?.category === "paid" ? (d.on_leave.half_day ? 0.5 : 1) : 0), 0),
        unpaid_leave_days: days.reduce((s, d) => s + (d.on_leave?.category === "unpaid" ? (d.on_leave.half_day ? 0.5 : 1) : 0), 0),
        holiday_days: days.filter((d) => d.holiday).length,
        night_shifts: days.filter((d) => d.is_night_shift && d.punches > 0).length,
        night_allowance_total: days
          .filter((d) => d.is_night_shift && d.punches > 0)
          .reduce((s, d) => s + d.night_allowance_amount, 0),
        incomplete_days: days.filter((d) => d.incomplete).length,
        ot_minutes: otTotal,
        ot_amount: (otTotal / 60) * (config.ot_rate_per_hour ?? 0),
        ot_not_counted_minutes: otNotCounted,
        ot_pending_minutes: days.reduce((s2, d) => s2 + d.ot_pending_minutes, 0),
        standard_minutes: standardTotal,
        actual_minutes: workingTotal - standardTotal,
      },
    };
  });
  tr.done(`${built.length} rows`);
  return built;
}

/** Category and paid_days_per_month per leave type (0109). paid_days_per_month is null until that migration is applied. */
async function leaveTypeRuleInfo(admin: ReturnType<typeof createAdminSupabase>, tenantId: string): Promise<Map<string, { category: string; paid_days_per_month: number | null }>> {
  let res = await admin.from("wfm_leave_types").select("id, category, paid_days_per_month").eq("tenant_id", tenantId);
  if (res.error && /paid_days_per_month/.test(res.error.message)) {
    res = (await admin.from("wfm_leave_types").select("id, category").eq("tenant_id", tenantId)) as typeof res;
  }
  if (res.error) return new Map();
  return new Map(((res.data ?? []) as { id: string; category: string; paid_days_per_month?: number | null }[])
    .map((t) => [t.id, { category: t.category, paid_days_per_month: t.paid_days_per_month ?? null }]));
}

/** Leave types with their 0109/0112 rules, falling back to the 0062 shape. */
async function activeLeaveTypesWithLimits(admin: ReturnType<typeof createAdminSupabase>, tenantId: string) {
  let res = await admin.from("wfm_leave_types").select("id, name, category, monthly_limit, paid_days_per_month, quota_period").eq("tenant_id", tenantId).eq("active", true);
  if (res.error && /monthly_limit|paid_days_per_month|quota_period/.test(res.error.message)) {
    res = (await admin.from("wfm_leave_types").select("id, name, category").eq("tenant_id", tenantId).eq("active", true)) as typeof res;
  }
  return ((res.data ?? []) as { id: string; name: string; category: string; monthly_limit?: number | null; paid_days_per_month?: number | null; quota_period?: "year" | "month" | null }[])
    .map((t) => ({ ...t, monthly_limit: t.monthly_limit ?? null, paid_days_per_month: t.paid_days_per_month ?? null, quota_period: t.quota_period ?? ("year" as const) }));
}

/** Leave balance per type for the month in view (yyyy-mm): this employee's
 * override quota (or the tenant default) minus days already taken -- over
 * the calendar year for a per-year quota, over that month for a per-month
 * one (0112). Carries the type's period, monthly cap and paid allowance so
 * the request screen can say so. */
export async function getLeaveBalance(tenantId: string, employeeId: string, yearMonth: string | number) {
  return (await getLeaveBalanceDetail(tenantId, employeeId, yearMonth)).rows;
}

/** getLeaveBalance plus what the screen needs to explain a rule by employment type: the types left out, and the type's name. */
export async function getLeaveBalanceDetail(tenantId: string, employeeId: string, yearMonth: string | number) {
  const admin = createAdminSupabase();
  const ym = typeof yearMonth === "number" ? `${yearMonth}-${new Date().toISOString().slice(5, 7)}` : yearMonth;
  const year = ym.slice(0, 4);
  const yearStart = `${year}-01-01`;
  const yearEnd = `${year}-12-31`;
  const monthStart = `${ym}-01`;
  const monthEnd = new Date(Date.UTC(Number(year), Number(ym.slice(5, 7)), 0)).toISOString().slice(0, 10);

  const config = await getWfmConfig(admin, tenantId);
  const todayKey = dateKeyInTz(new Date(), config.timezone);
  const { data: empRow } = await admin.from("employees").select("employment_type").eq("id", employeeId).eq("tenant_id", tenantId).maybeSingle();
  const empType = (empRow?.employment_type as string | null | undefined) ?? null;
  const empTypeLabel = config.employment_types.find((t) => t.code === empType)?.label ?? empType ?? "";

  const [types, { data: quotas }, { data: leaves }] = await Promise.all([
    activeLeaveTypesWithLimits(admin, tenantId),
    admin.from("wfm_leave_quotas").select("leave_type_id, employee_id, annual_quota").eq("tenant_id", tenantId),
    admin.from("wfm_leave_records").select("leave_type_id, date_from, date_to, half_day")
      .eq("tenant_id", tenantId).eq("employee_id", employeeId)
      .lte("date_from", yearEnd).gte("date_to", yearStart),
  ]);

  // A type the employee's employment type is not offered is left out (rules by employment type). Judged for today.
  const offered = types.map((t) => ({ t, rule: leaveRuleFor(empType, t, config, todayKey) })).filter((x) => x.rule.eligible);

  const rows = offered.map(({ t, rule }) => {
    const override = (quotas ?? []).find((q) => q.leave_type_id === t.id && q.employee_id === employeeId);
    const defaultQuota = (quotas ?? []).find((q) => q.leave_type_id === t.id && !q.employee_id);
    const quota = override?.annual_quota ?? defaultQuota?.annual_quota ?? 0;

    // A per-month quota counts only the month in view; per-year, the year.
    const [winStart, winEnd] = t.quota_period === "month" ? [monthStart, monthEnd] : [yearStart, yearEnd];
    let used = 0;
    for (const l of (leaves ?? []).filter((l) => l.leave_type_id === t.id)) {
      if (l.date_to < winStart || l.date_from > winEnd) continue;
      const from = l.date_from < winStart ? winStart : l.date_from;
      const to = l.date_to > winEnd ? winEnd : l.date_to;
      const days = Math.round((new Date(to).getTime() - new Date(from).getTime()) / 86_400_000) + 1;
      used += l.half_day ? days * 0.5 : days;
    }

    return {
      leave_type_id: t.id, name: t.name, category: t.category, quota, used, balance: quota - used,
      period: t.quota_period, monthly_limit: t.monthly_limit, paid_days_per_month: t.paid_days_per_month,
      // How the days of this type are paid for this person, and whether the employment type set that (see leavePayLabel).
      pay: (rule.unpaid ? "unpaid" : rule.paid_days_per_month !== null && rule.paid_days_per_month > 0 ? { paid_days_per_month: rule.paid_days_per_month } : "paid") as "paid" | "unpaid" | { paid_days_per_month: number },
      pay_source: rule.source,
      rule,
      employment_type_label: rule.source === "type" ? empTypeLabel : null,
    };
  });
  return {
    rows,
    notOffered: types.filter((t) => !leaveRuleFor(empType, t, config, todayKey).eligible).map((t) => ({ id: t.id, name: t.name })),
    employmentTypeLabel: empTypeLabel,
  };
}
