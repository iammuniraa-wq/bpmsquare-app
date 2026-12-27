import "server-only";

import { cache } from "react";
import { redirect } from "next/navigation";
import { requireTenantUser, createAdminSupabase, getTenantMembership } from "@/lib/supabase-server";
import { tenantHasFeature } from "@/lib/tenant";
import { resolvePermissions } from "@/lib/permissions";
import { DEFAULT_WFM_CONFIG, ROUTES, type TenantConfig, type TenantFeatures, type WfmConfig } from "@/lib/constants";
import type { WfmEmployee, PresenceKind, PunchState } from "./types";
import { deriveState, isSessionStart } from "./types";
import { computeDayHours, shiftDayKey, workSessions, type DayHours } from "./hours";
import { makeShiftResolver, type RosterLike, type ShiftLike } from "./effectiveShift";
import { inRangeOrFilter, obsoleteLabel } from "./obsolete";
import { rulesFor } from "./typeRules";
import type { SupabaseClient } from "@supabase/supabase-js";

import { readAllPages } from "@/lib/pagedRead";
import { readPhotoVersions } from "./profilePhoto";
import { reportExcludedIds } from "./reportExclusion";
export type WfmContext = {
  supabase: SupabaseClient;
  tenantId: string;
  userId: string;
  role: "admin" | "member";
  /** This login's employee record (via tenant_users.employee_id), if linked. */
  employee: WfmEmployee | null;
  /** Tenant admins and wfm_role=supervisor employees. */
  isSupervisor: boolean;
};

const EMPLOYEE_COLS =
  "id, employee_code, first_name, last_name, phone, status, employment_type, shift_id, site_id, wfm_role, technician_id, enrolled_photo_path, consent_recorded_at";

/**
 * Auth + feature gate for every /api/wfm/** route. Throws the same
 * { status, message } shape as requireTenantUser() so routes handle both
 * with one catch. WFM tables are read-only under RLS by design — all
 * writes in wfm routes use createAdminSupabase() with explicit tenant
 * filters (see 0062_wfm_module.sql header).
 *
 * cache()-wrapped: a single WFM page render calls this several times over --
 * once through requireWfmSupervisorPage()'s guard, again directly in the
 * page body (e.g. /wfm/me), and the payload builders each need the ctx too.
 * Without the cache each call re-ran the tenant_users membership lookup and
 * the employees record fetch, so a page did those two round-trips 2-3× in
 * series. The request-scoped cache collapses them to one. Same reasoning as
 * getAuthUser / createServerSupabase, which this ultimately depends on.
 */
export const requireWfm = cache(async function requireWfm(): Promise<WfmContext> {
  const { supabase, tenantId, userId, role } = await requireTenantUser();

  if (!(await tenantHasFeature(supabase, tenantId, "wfm"))) {
    throw { status: 404, message: "Not found" };
  }

  // getTenantMembership is already cache()-wrapped and already read this
  // exact tenant_users row (for the password gate) earlier in the request --
  // reuse it instead of issuing a second identical query.
  const [membership, perms] = await Promise.all([
    getTenantMembership(tenantId, userId),
    resolvePermissions(supabase, tenantId, userId, role),
  ]);

  let employee: WfmEmployee | null = null;
  if (membership?.employee_id) {
    const fetchEmployee = (cols: string) =>
      supabase
        .from("employees")
        .select(cols)
        .eq("tenant_id", tenantId)
        .eq("id", membership.employee_id as string)
        .maybeSingle();
    // 42703 = undefined column: migrations 0126 and 0127 are applied by hand and
    // either may be pending. This select backs every WFM route, so failing here
    // would take punching down with it. Try the full set, then fall back one
    // step at a time -- a missing remote_mode alone (0126 applied, 0127 not)
    // must NOT also lose the override, or everyone allowed from their phone
    // would silently fall back to the workspace setting.
    const undefinedColumn = (r: { error?: unknown }) => (r.error as { code?: string } | null | undefined)?.code === "42703";
    let res = await fetchEmployee(`${EMPLOYEE_COLS}, self_service_override, remote_mode`);
    if (res.error && undefinedColumn(res)) res = await fetchEmployee(`${EMPLOYEE_COLS}, self_service_override`);
    if (res.error && undefinedColumn(res)) res = await fetchEmployee(EMPLOYEE_COLS);
    employee = (res.data as unknown as WfmEmployee | null) ?? null;
  }

  // A Business Role that explicitly grants edit access on "wfm" counts as
  // supervisor too, alongside tenant admins and employee.wfm_role ===
  // "supervisor". Deliberately NOT perms.unrestricted -- that's also true
  // for a plain member with zero roles assigned (today's "no role = full
  // access" default elsewhere in the app), and that must never silently
  // promote someone to WFM supervisor just because nobody's scoped them
  // yet. Only an explicit grant (perms.grants has a real entry) counts.
  const grantedViaRole = perms.grants.get("wfm")?.canEdit === true;

  return {
    supabase,
    tenantId,
    userId,
    role,
    employee,
    isSupervisor: role === "admin" || employee?.wfm_role === "supervisor" || grantedViaRole,
  };
});

/** requireWfm + must be an active employee (punch/timesheet/corrections). */
export async function requireWfmEmployee(): Promise<WfmContext & { employee: WfmEmployee }> {
  const ctx = await requireWfm();
  if (!ctx.employee || ctx.employee.status !== "active") {
    throw { status: 403, message: "No active employee profile" };
  }
  return ctx as WfmContext & { employee: WfmEmployee };
}

/**
 * requireWfm + supervisor or admin (live board, corrections queue, management).
 *
 * `feature` additionally requires a sub-module flag beyond `wfm` itself --
 * project costing is the first (0104). It 404s rather than 403s, matching
 * requireWfm's own missing-feature behaviour: a tenant that didn't buy a
 * module shouldn't learn the endpoint exists.
 */
export async function requireWfmSupervisor(
  opts?: { feature?: keyof TenantFeatures }
): Promise<WfmContext> {
  const ctx = await requireWfm();
  if (!ctx.isSupervisor) throw { status: 403, message: "Forbidden" };
  if (opts?.feature && !(await tenantHasFeature(ctx.supabase, ctx.tenantId, opts.feature))) {
    throw { status: 404, message: "Not found" };
  }
  return ctx;
}

/**
 * Page-level guard for WFM's supervisor-only screens (Live board,
 * Employees, Corrections, Roster, Leave & Holidays, Monthly Summary). A plain
 * wfm_role=employee login now holds the "wfm" workcenter grant too (needed
 * so My Workforce is reachable) -- requireWorkcenterView("wfm") alone no
 * longer excludes them, so this is the actual enforcement boundary against
 * manual URL access, mirroring requireWorkcenterView's redirect-not-throw
 * shape since it runs in a page server component, not an API route.
 */
export async function requireWfmSupervisorPage(): Promise<void> {
  let ctx: WfmContext | undefined;
  try {
    ctx = await requireWfm();
  } catch {
    redirect(ROUTES.dashboard);
  }
  if (!ctx.isSupervisor) redirect(ROUTES.wfmMe);
}

// Request-cached on tenantId ALONE. getWfmConfig is called 20+ times across
// the module and often twice in one request (a route + the getMonthlySummary
// it calls), each re-reading tenants.config -- a wasted Seoul round-trip every
// time. cache() keys by argument identity, so the public getWfmConfig(supabase,
// tenantId) can't be cached directly: callers pass a fresh createAdminSupabase()
// object each time, which defeats the key. This inner helper takes only
// tenantId and builds its own admin client, so every caller in one request
// shares a single read.
const getWfmConfigCached = cache(async (tenantId: string): Promise<WfmConfig> => {
  const admin = createAdminSupabase();
  const { data } = await admin.from("tenants").select("config").eq("id", tenantId).maybeSingle();
  return withWfmDefaults(data?.config as TenantConfig | null | undefined);
});

function withWfmDefaults(config: TenantConfig | null | undefined): WfmConfig {
  const stored = (config?.wfm ?? {}) as Partial<WfmConfig>;
  return {
    ...DEFAULT_WFM_CONFIG,
    ...stored,
    // The nested groups need their own merge: a tenant row written before a
    // new key existed would otherwise drop that key to undefined under the
    // top-level spread (e.g. punch_types saved when only `ot` existed).
    notifications: { ...DEFAULT_WFM_CONFIG.notifications, ...(stored.notifications ?? {}) },
    punch_types: { ...DEFAULT_WFM_CONFIG.punch_types, ...(stored.punch_types ?? {}) },
    costing: { ...DEFAULT_WFM_CONFIG.costing, ...(stored.costing ?? {}) },
    long_day_alert: { ...DEFAULT_WFM_CONFIG.long_day_alert, ...(stored.long_day_alert ?? {}) },
    break_alert: { ...DEFAULT_WFM_CONFIG.break_alert, ...(stored.break_alert ?? {}) },
    holiday_week_alert: { ...DEFAULT_WFM_CONFIG.holiday_week_alert, ...(stored.holiday_week_alert ?? {}) },
    saturday_rule: { ...DEFAULT_WFM_CONFIG.saturday_rule, ...(stored.saturday_rule ?? {}) },
    standard_hours: { ...DEFAULT_WFM_CONFIG.standard_hours, ...(stored.standard_hours ?? {}) },
    type_rules: stored.type_rules && typeof stored.type_rules === "object" ? stored.type_rules : {},
    // An empty/absent list means "never configured" -- fall back to the seed
    // pair rather than leaving a tenant with no selectable employment type.
    employment_types:
      Array.isArray(stored.employment_types) && stored.employment_types.length > 0
        ? stored.employment_types
        : DEFAULT_WFM_CONFIG.employment_types,
  };
}

/** For jobs that delete, bill or send: a failed read throws, so the workspace is skipped instead of run on defaults. */
export async function readWfmConfigStrict(admin: SupabaseClient, tenantId: string): Promise<WfmConfig> {
  const { data, error } = await admin.from("tenants").select("config").eq("id", tenantId).maybeSingle();
  if (error || !data) throw new Error(`could not read the workforce settings: ${error?.message ?? "workspace not found"}`);
  return withWfmDefaults(data.config as TenantConfig | null);
}

/** Tenant WFM config with defaults filled in. Request-cached on tenantId --
 * the `supabase` arg is kept for call-site compatibility but ignored, so the
 * cache isn't defeated by callers passing fresh admin clients. */
export async function getWfmConfig(_supabase: SupabaseClient, tenantId: string): Promise<WfmConfig> {
  return getWfmConfigCached(tenantId);
}

// ── Geofence ─────────────────────────────────────────────────────────────
// Pure math lives in ./geofence (no server deps, directly unit-testable);
// re-exported here so every existing `from "@/lib/wfm/server"` import keeps
// working unchanged.
export { haversineMeters, matchSite } from "./geofence";

/**
 * Formatters memoised per IANA timezone -- see hours.ts for the full reasoning
 * and docs/performance-and-scale.md R2. Building an Intl.DateTimeFormat is an
 * ICU construction costing order 100us and several KB; these three run inside
 * per-employee and per-day loops on the live board, the punch-state check and
 * the Saturday rule. Keyed by timezone and a pure function of it, so nothing
 * tenant-scoped is retained across requests.
 */
const offsetFormatters = new Map<string, Intl.DateTimeFormat>();
const dateKeyFormatters = new Map<string, Intl.DateTimeFormat>();

function tzOffsetMs(timezone: string, utcDate: Date): number {
  let dtf = offsetFormatters.get(timezone);
  if (!dtf) {
    dtf = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit",
      hour12: false,
    });
    offsetFormatters.set(timezone, dtf);
  }
  const parts = Object.fromEntries(dtf.formatToParts(utcDate).map((p) => [p.type, p.value]));
  const asUtc = Date.UTC(
    +parts.year, +parts.month - 1, +parts.day,
    +parts.hour % 24, +parts.minute, +parts.second
  );
  return asUtc - utcDate.getTime();
}

/** The UTC instant of `time` (HH:MM[:SS]) on `dateKey` (YYYY-MM-DD) in `timezone`. */
export function zonedTimestamp(dateKey: string, time: string, timezone: string): Date {
  const hms = time.length === 5 ? `${time}:00` : time;
  const naive = new Date(`${dateKey}T${hms}Z`);
  return new Date(naive.getTime() - tzOffsetMs(timezone, naive));
}

/** Today's date key (YYYY-MM-DD) in the tenant's timezone. */
export function dateKeyInTz(ts: Date, timezone: string): string {
  let f = dateKeyFormatters.get(timezone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    dateKeyFormatters.set(timezone, f);
  }
  return f.format(ts);
}

// ── FSM bridge ───────────────────────────────────────────────────────────
// The presence-event stream was deliberately designed source-agnostic (see
// 0062_wfm_module.sql) so the Field module could read it without WFM ever
// coupling to `source=web_selfie`. This is the first consumer: technicians
// (src/lib/types.ts Technician) get a live in/break/out signal wherever
// their `employees.technician_id` link exists, alongside their existing
// static `status` field -- which stays untouched, since it's a separate,
// manually-set concept (active/on_leave/inactive as an HR state, not "is
// this person clocked in right now").

/**
 * Current WFM punch state for every technician that has a linked, active
 * employee record. Technicians with no link (or whose tenant has wfm off)
 * simply have no entry in the returned map -- callers should treat a
 * missing key as "no live signal available", not "out".
 */
export async function getTechnicianLiveStates(
  tenantId: string,
  technicianIds: string[]
): Promise<Map<string, PunchState>> {
  const ids = [...new Set(technicianIds)].filter(Boolean);
  if (ids.length === 0) return new Map();

  const admin = createAdminSupabase();
  const todayKey = dateKeyInTz(new Date(), (await getWfmConfig(admin, tenantId)).timezone);
  const { data: employees } = await admin
    .from("employees")
    .select("id, technician_id")
    .eq("tenant_id", tenantId)
    .or(inRangeOrFilter(todayKey))
    .in("technician_id", ids);

  const empIdByTechId = new Map(
    (employees ?? [])
      .filter((e) => e.technician_id)
      .map((e) => [e.technician_id as string, e.id as string])
  );
  if (empIdByTechId.size === 0) return new Map();

  const since = new Date(Date.now() - 36 * 60 * 60 * 1000).toISOString();
  const { data: events } = await readAllPages((lo, hi) => admin
    .from("wfm_presence_events")
    .select("employee_id, kind, ts")
    .eq("tenant_id", tenantId)
    .in("employee_id", [...empIdByTechId.values()])
    .is("superseded_by", null)
    .gte("ts", since)
    .order("ts", { ascending: true }).order("id", { ascending: true }).range(lo, hi));

  const eventsByEmployee = new Map<string, { kind: PresenceKind }[]>();
  for (const e of events ?? []) {
    const key = e.employee_id as string;
    if (!eventsByEmployee.has(key)) eventsByEmployee.set(key, []);
    eventsByEmployee.get(key)!.push({ kind: e.kind as PresenceKind });
  }

  const result = new Map<string, PunchState>();
  for (const [techId, empId] of empIdByTechId) {
    result.set(techId, deriveState(eventsByEmployee.get(empId) ?? []));
  }
  return result;
}

export type TechnicianDayAttendance = {
  events: { kind: PresenceKind; ts: string; within_geofence: boolean | null }[];
  hours: DayHours;
};

/**
 * A linked technician's actual WFM punches for one calendar day (tenant
 * timezone) -- e.g. a work order's scheduled_for date. Lets a Work Order
 * cross-check its manually-entered VisitLog against tamper-evident
 * attendance data. Returns null when the technician has no linked, active
 * WFM employee (nothing to show, not an error).
 */
export async function getTechnicianAttendanceForDate(
  tenantId: string,
  technicianId: string,
  dateKey: string
): Promise<TechnicianDayAttendance | null> {
  const admin = createAdminSupabase();
  const { data: employee } = await admin
    .from("employees")
    .select("id, shift_id")
    .eq("tenant_id", tenantId)
    .eq("technician_id", technicianId)
    .or(inRangeOrFilter(dateKey))
    .maybeSingle();
  if (!employee) return null;

  const [config, { data: shift }] = await Promise.all([
    getWfmConfig(admin, tenantId),
    employee.shift_id
      ? admin.from("wfm_shifts").select("start_time, crosses_midnight").eq("id", employee.shift_id).eq("tenant_id", tenantId).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  const dayStart = zonedTimestamp(dateKey, "00:00", config.timezone);
  const windowStart = new Date(dayStart.getTime() - 12 * 60 * 60 * 1000);
  const windowEnd = new Date(dayStart.getTime() + 36 * 60 * 60 * 1000);

  const { data: events } = await readAllPages((lo, hi) => admin
    .from("wfm_presence_events")
    .select("kind, ts, within_geofence")
    .eq("tenant_id", tenantId)
    .eq("employee_id", employee.id)
    .is("superseded_by", null)
    .gte("ts", windowStart.toISOString())
    .lte("ts", windowEnd.toISOString())
    .order("ts", { ascending: true }).order("id", { ascending: true }).range(lo, hi));

  const dayEvents = (events ?? []).filter(
    (e) => shiftDayKey(new Date(e.ts as string), config.timezone, shift) === dateKey
  ) as TechnicianDayAttendance["events"];

  const endRef = dayEvents.length > 0 ? new Date(dayEvents[dayEvents.length - 1].ts) : dayStart;
  return { events: dayEvents, hours: computeDayHours(dayEvents, endRef) };
}

// ── Live board snapshot ────────────────────────────────────────────────────
// Shared by the /api/wfm/live-board route and the Analytics "today's
// attendance" / "night shift cost" metrics, so both read exactly the same
// late/absent/leave/holiday computation instead of two copies drifting.

export type WfmLiveBoardRow = {
  employee_id: string;
  employee_code: string | null;
  full_name: string;
  employment_type: string;
  home_site_id: string | null;
  home_site_name: string | null;
  shift_name: string | null;
  is_night_shift: boolean;
  night_allowance_amount: number;
  state: PunchState;
  first_in: string | null;
  last_out: string | null;
  late: boolean;
  absent: boolean;
  on_leave: boolean;
  outside_geofence: boolean;
  face_mismatch: boolean;
  low_accuracy: boolean;
  punches: number;
  /** Profile photo version, or null (no photo / photos off). */
  photo_v?: number | null;
};

export type WfmLiveBoardSnapshot = {
  date: string;
  timezone: string;
  is_week_off: boolean;
  is_holiday: boolean;
  sites: { id: string; name: string; active: boolean }[];
  rows: WfmLiveBoardRow[];
};

function stateFromLastKind(kind: PresenceKind | null): PunchState {
  if (kind === "break_end" || (kind !== null && isSessionStart(kind))) return "in";
  if (kind === "break_start") return "break";
  return "out";
}

export async function getWfmLiveBoardSnapshot(
  tenantId: string,
  /** Null = unrestricted (tenant admin). An array narrows the board to the
   * caller's own subtree -- a site supervisor must not see other sites. */
  employeeIds?: string[] | null
): Promise<WfmLiveBoardSnapshot> {
  const admin = createAdminSupabase();
  const config = await getWfmConfig(admin, tenantId);
  const now = new Date();
  const todayKey = dateKeyInTz(now, config.timezone);

  const [{ data: employees }, { data: shifts }, { data: rosterToday }, { data: sites }, { data: events }, { data: holidays }, { data: leaves }, excluded] =
    await Promise.all([
      readAllPages((lo, hi) => {
        let q = admin
          .from("employees")
          .select("id, employee_code, first_name, last_name, employment_type, wfm_role, shift_id, site_id, status, valid_to")
          .eq("tenant_id", tenantId)
          // Active, plus an obsolete employee through their last day (valid_to).
          .or(inRangeOrFilter(todayKey));
        if (employeeIds) q = q.in("id", employeeIds);
        return q.order("first_name").order("id", { ascending: true }).range(lo, hi);
      }),
      admin.from("wfm_shifts").select("*").eq("tenant_id", tenantId),
      readAllPages((lo, hi) => admin.from("wfm_roster_assignments")
        .select("employee_id, date, shift_id, is_day_off")
        .eq("tenant_id", tenantId)
        .eq("date", todayKey).order("id", { ascending: true }).range(lo, hi)),
      admin.from("wfm_sites").select("id, name, active").eq("tenant_id", tenantId),
      readAllPages((lo, hi) => {
        let q = admin
          .from("wfm_presence_events")
          .select("id, employee_id, kind, ts, site_id, within_geofence, selfie_path, flags")
          .eq("tenant_id", tenantId)
          .is("superseded_by", null)
          .gte("ts", new Date(now.getTime() - 36 * 60 * 60 * 1000).toISOString());
        // A scoped supervisor's board only ever shows their own people, so
        // reading the whole tenant's punches for it was wasted work.
        if (employeeIds) q = q.in("employee_id", employeeIds);
        return q.order("ts", { ascending: true }).order("id", { ascending: true }).range(lo, hi);
      }),
      admin.from("wfm_holidays").select("date, applies_to").eq("tenant_id", tenantId).eq("date", todayKey),
      readAllPages((lo, hi) => admin
        .from("wfm_leave_records")
        .select("employee_id, half_day")
        .eq("tenant_id", tenantId)
        .lte("date_from", todayKey)
        .gte("date_to", todayKey).order("id", { ascending: true }).range(lo, hi)),
      // "Leave out of attendance reports": never on the board, so never in its counts or the dashboard tiles built on it.
      reportExcludedIds(admin, tenantId),
    ]);

  const shiftById = new Map((shifts ?? []).map((s) => [s.id, s]));
  const siteById = new Map((sites ?? []).map((s) => [s.id, s]));
  const leavesByEmp = new Map((leaves ?? []).map((l) => [l.employee_id, l]));

  const eventsByEmp = new Map<string, NonNullable<typeof events>>();
  for (const e of events ?? []) {
    const key = e.employee_id as string;
    if (!eventsByEmp.has(key)) eventsByEmp.set(key, []);
    eventsByEmp.get(key)!.push(e);
  }

  const weekdayName = new Intl.DateTimeFormat("en-US", { timeZone: config.timezone, weekday: "short" }).format(now);
  const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(weekdayName);
  const isWeekOff = config.week_off_days.includes(weekday);

  // Today's roster decides the expected shift; the standing one is only the
  // fallback. Without this a rostered night worker checking in on time is
  // shown LATE against the day shift they don't work.
  const resolveShift = makeShiftResolver(
    (rosterToday ?? []) as RosterLike[],
    shiftById as Map<string, ShiftLike>,
    new Map((employees ?? []).map((e) => [e.id as string, (e.shift_id as string | null) ?? null]))
  );

  const rows: WfmLiveBoardRow[] = (employees ?? []).filter((emp) => !excluded.has(emp.id as string)).map((emp) => {
    const effective = resolveShift(emp.id as string, todayKey);
    const expected = effective.shift;
    // Event bucketing still uses the standing shift -- see the note in
    // monthlySummary: a day must be chosen before its roster can be read.
    const shift = emp.shift_id ? shiftById.get(emp.shift_id) : null;
    // Shift-day attribution (§6): a night shift's events all belong to the
    // shift's START date, not their own raw calendar date -- otherwise a
    // 22:00 check-in and a 06:00-next-day check-out would land on two
    // different "days" and neither would show a complete shift.
    const empEvents = (eventsByEmp.get(emp.id) ?? []).filter(
      (e) => shiftDayKey(new Date(e.ts), config.timezone, shift) === todayKey
    );
    const lastKind = (empEvents[empEvents.length - 1]?.kind as PresenceKind) ?? null;
    const state = stateFromLastKind(lastKind);
    const firstIn = empEvents.find((e) => isSessionStart(e.kind as PresenceKind)) ?? null;
    // From the sessions, not a reversed scan of the raw events -- see the
    // same fix in monthlySummary. A check-out closing a session that began on
    // an earlier day sits in today's bucket, and a raw scan reports it as
    // today's last out, producing the impossible "in 11:31 / out 09:30" a
    // supervisor saw on this board (2026-09-04). workSessions ignores a close
    // with no session open, so only a session that genuinely ended here can
    // be reported.
    const lastOut = [...workSessions(empEvents, now)].reverse().find((s) => s.out !== null)?.out ?? null;

    const onLeave = leavesByEmp.has(emp.id);
    const holiday = (holidays ?? []).some(
      (h) => h.applies_to === "all" || h.applies_to === emp.employment_type
    );

    let late = false;
    let absent = false;
    // Weekly off is per employee (rules by employment type); a type with no rule gets the board-wide value.
    const empWeekOff = rulesFor(emp.employment_type, config, todayKey).week_off_days.includes(weekday);
    if (expected && !effective.isDayOff && !onLeave && !holiday && !empWeekOff) {
      const graceEnd = new Date(
        zonedTimestamp(todayKey, expected.start_time, config.timezone).getTime() +
          expected.grace_minutes * 60 * 1000
      );
      if (firstIn) {
        late = firstIn.kind === "check_in" && new Date(firstIn.ts).getTime() > graceEnd.getTime();
      } else if (now.getTime() > graceEnd.getTime()) {
        absent = true;
      }
    }

    const outsideGeofence = empEvents.some((e) => e.within_geofence === false);
    const faceMismatch = empEvents.some(
      (e) => ((e.flags as Record<string, unknown> | null) ?? {})["face_mismatch"] === true
    );
    const lowAccuracy = empEvents.some(
      (e) => ((e.flags as Record<string, unknown> | null) ?? {})["low_accuracy"] === true
    );

    return {
      employee_id: emp.id,
      employee_code: emp.employee_code,
      full_name: obsoleteLabel([emp.first_name, emp.last_name].filter(Boolean).join(" "), emp),
      employment_type: emp.employment_type,
      home_site_id: emp.site_id,
      home_site_name: emp.site_id ? (siteById.get(emp.site_id)?.name ?? null) : null,
      shift_name: shift?.name ?? null,
      is_night_shift: shift?.is_night_shift ?? false,
      night_allowance_amount: shift?.night_allowance_amount ?? 0,
      state,
      first_in: firstIn?.ts ?? null,
      last_out: lastOut,
      late,
      absent,
      on_leave: onLeave,
      outside_geofence: outsideGeofence,
      face_mismatch: faceMismatch,
      low_accuracy: lowAccuracy,
      punches: empEvents.length,
    };
  });

  // Photo versions for the rows only: one read of the (small) photo table. Missing table: no photos.
  const photos = await readPhotoVersions(admin, tenantId, employeeIds ?? undefined).catch(() => null);
  if (photos) for (const r of rows) r.photo_v = photos.versions.get(r.employee_id) ?? null;

  return {
    date: todayKey,
    timezone: config.timezone,
    is_week_off: isWeekOff,
    is_holiday: (holidays ?? []).length > 0,
    sites: ((sites ?? []) as { id: string; name: string; active: boolean }[]).filter((s) => s.active),
    rows,
  };
}
