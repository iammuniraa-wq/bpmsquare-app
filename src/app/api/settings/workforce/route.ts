import { NextResponse, type NextRequest } from "next/server";
import { revalidateTag } from "next/cache";
import { requireTenantUser, createAdminSupabase, getAuthUser } from "@/lib/supabase-server";
import { tenantHasFeature } from "@/lib/tenant";
import { DEFAULT_WFM_CONFIG, type TenantConfig, type WfmConfig, type WfmCostingConfig, type WfmTypeRules } from "@/lib/constants";
import { dateKeyInTz } from "@/lib/wfm/server";
import { cleanTypeEntry, diffTypeRules } from "@/lib/wfm/typeRules";
import { MAX_RETENTION_DAYS } from "@/lib/wfm/retention";
import { isTimeZone } from "@/lib/timeZone";
import { diffForLog, logChange, type ChangeEntry } from "@/lib/changeLog";

// GET /api/settings/workforce — tenant WFM config with defaults filled in.
export async function GET() {
  let supabase, tenantId;
  try {
    ({ supabase, tenantId } = await requireTenantUser());
  } catch (e: unknown) {
    const err = e as { status: number; message: string };
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  if (!(await tenantHasFeature(supabase, tenantId, "wfm"))) {
    return NextResponse.json({ error: "Workforce isn't enabled for your workspace" }, { status: 403 });
  }

  const { data, error } = await supabase.from("tenants").select("config").eq("id", tenantId).single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const stored = ((data?.config as TenantConfig | null)?.wfm ?? {}) as Partial<WfmConfig>;
  // notifications is deep-merged, not spread whole -- a tenant that saved
  // this config before a new notification key existed would otherwise get
  // that key back as undefined instead of its real default (this GET is
  // what feeds the Settings checkboxes, unlike getWfmConfig elsewhere in the
  // app, which already merges this way).
  return NextResponse.json({
    ...DEFAULT_WFM_CONFIG,
    ...stored,
    notifications: { ...DEFAULT_WFM_CONFIG.notifications, ...(stored.notifications ?? {}) },
    saturday_rule: { ...DEFAULT_WFM_CONFIG.saturday_rule, ...(stored.saturday_rule ?? {}) },
    long_day_alert: { ...DEFAULT_WFM_CONFIG.long_day_alert, ...(stored.long_day_alert ?? {}) },
    break_alert: { ...DEFAULT_WFM_CONFIG.break_alert, ...(stored.break_alert ?? {}) },
    holiday_week_alert: { ...DEFAULT_WFM_CONFIG.holiday_week_alert, ...(stored.holiday_week_alert ?? {}) },
    type_rules: stored.type_rules && typeof stored.type_rules === "object" ? stored.type_rules : {},
  });
}

const FACE_MODES = ["off", "flag_only"];
const GEOFENCE_MODES = ["block", "flag", "off"];
const SELFIE_MODES = ["off", "shift", "all"];
const FACE_PUNCH_MODES = ["off", "kiosk"];
const NOTIFICATION_KEYS = [
  "late_arrival", "correction_pending", "correction_resolved", "leave_pending", "leave_resolved", "recheck_flagged",
  "advance_request_pending", "clarification_message",
] as const;
const PUNCH_TYPE_KEYS = ["ot", "mobile_work", "business_trip"] as const;
// Codes are what employees.employment_type stores -- keep them machine-safe
// and stable; only the label is meant to be edited freely afterwards.
const CODE_RE = /^[a-z0-9_]{1,40}$/;

// PUT /api/settings/workforce — update tenant WFM config (admin only).
export async function PUT(request: NextRequest) {
  let tenantId, role, userId;
  try {
    ({ tenantId, role, userId } = await requireTenantUser());
  } catch (e: unknown) {
    const err = e as { status: number; message: string };
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  if (role !== "admin") return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const admin = createAdminSupabase();
  if (!(await tenantHasFeature(admin, tenantId, "wfm"))) {
    return NextResponse.json({ error: "Workforce isn't enabled for your workspace" }, { status: 403 });
  }

  const body = (await request.json().catch(() => null)) as Partial<WfmConfig> | null;
  if (!body) return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });

  const next: Partial<WfmConfig> = {};
  if (typeof body.timezone === "string" && body.timezone.trim()) {
    // Scheduled jobs and timesheets format dates in this zone: a name that does not exist must never be saved.
    if (!isTimeZone(body.timezone.trim())) return NextResponse.json({ error: "Unknown time zone" }, { status: 422 });
    next.timezone = body.timezone.trim();
  }
  if (typeof body.deduct_breaks === "boolean") next.deduct_breaks = body.deduct_breaks;
  if (typeof body.leave_carry_forward === "boolean") next.leave_carry_forward = body.leave_carry_forward;
  if (typeof body.late_marks_per_half_day === "number" && body.late_marks_per_half_day > 0) {
    next.late_marks_per_half_day = Math.round(body.late_marks_per_half_day);
  }
  if (typeof body.selfie_retention_days === "number" && body.selfie_retention_days > 0) {
    next.selfie_retention_days = Math.min(MAX_RETENTION_DAYS, Math.max(1, Math.round(body.selfie_retention_days)));
  }
  if (typeof body.face_verification_mode === "string" && FACE_MODES.includes(body.face_verification_mode)) {
    next.face_verification_mode = body.face_verification_mode as WfmConfig["face_verification_mode"];
  }
  if (typeof body.face_punch === "string" && FACE_PUNCH_MODES.includes(body.face_punch)) {
    next.face_punch = body.face_punch as WfmConfig["face_punch"];
  }
  if (
    Array.isArray(body.week_off_days) &&
    body.week_off_days.every((d) => typeof d === "number" && d >= 0 && d <= 6)
  ) {
    next.week_off_days = [...new Set(body.week_off_days)].sort();
  }
  if (typeof body.geofence_mode === "string" && GEOFENCE_MODES.includes(body.geofence_mode)) {
    next.geofence_mode = body.geofence_mode as WfmConfig["geofence_mode"];
  }
  if (typeof body.require_location === "boolean") {
    next.require_location = body.require_location;
  }
  if (typeof body.employee_self_service === "boolean") {
    next.employee_self_service = body.employee_self_service;
  }
  if (body.home_landing === "dashboard" || body.home_landing === "my_workforce") {
    next.home_landing = body.home_landing;
  }
  if (body.login_mode === "email" || body.login_mode === "code") {
    next.login_mode = body.login_mode;
  }
  if (typeof body.face_login === "boolean") {
    next.face_login = body.face_login;
  }
  if (typeof body.passkey_login === "boolean") {
    next.passkey_login = body.passkey_login;
  }
  if (typeof body.selfie_mode === "string" && SELFIE_MODES.includes(body.selfie_mode)) {
    next.selfie_mode = body.selfie_mode as WfmConfig["selfie_mode"];
  }
  if (typeof body.ot_rate_per_hour === "number" && isFinite(body.ot_rate_per_hour) && body.ot_rate_per_hour >= 0) {
    next.ot_rate_per_hour = body.ot_rate_per_hour;
  }
  // A whole number of minutes: it is compared with a day's approved OT, which
  // is stored in whole minutes. Capped at a day so a typo can't silently
  // switch overtime off for everyone.
  if (typeof body.ot_min_minutes === "number" && isFinite(body.ot_min_minutes) && body.ot_min_minutes >= 0) {
    next.ot_min_minutes = Math.min(1440, Math.round(body.ot_min_minutes));
  }
  if (typeof body.payroll_by_location === "boolean") {
    next.payroll_by_location = body.payroll_by_location;
  }
  // Quarter hours, and anything that is not a usable figure is stored as null (= the shift length), never clamped: a
  // silently "fixed" value would change every person's Actual Hrs to a figure nobody typed.
  if (body.standard_hours && typeof body.standard_hours === "object") {
    const incoming = body.standard_hours as { weekday?: unknown; saturday?: unknown };
    const hours = (v: unknown): number | null =>
      typeof v === "number" && Number.isFinite(v) && v > 0 && v <= 24 ? Math.round(v * 4) / 4 : null;
    next.standard_hours = { weekday: hours(incoming.weekday), saturday: hours(incoming.saturday) };
  }
  if (typeof body.timesheet_min_minutes === "number" && isFinite(body.timesheet_min_minutes) && body.timesheet_min_minutes >= 0) {
    next.timesheet_min_minutes = Math.min(1440, Math.round(body.timesheet_min_minutes));
  }
  if (body.punch_types && typeof body.punch_types === "object") {
    const incoming = body.punch_types as Partial<WfmConfig["punch_types"]>;
    const punchTypes: Partial<WfmConfig["punch_types"]> = {};
    for (const key of PUNCH_TYPE_KEYS) {
      if (typeof incoming[key] === "boolean") punchTypes[key] = incoming[key];
    }
    if (Object.keys(punchTypes).length > 0) {
      next.punch_types = { ...DEFAULT_WFM_CONFIG.punch_types, ...punchTypes };
    }
  }
  if (Array.isArray(body.employment_types)) {
    const cleaned = body.employment_types
      .filter((t): t is { code: string; label: string } =>
        !!t && typeof t.code === "string" && typeof t.label === "string" &&
        CODE_RE.test(t.code.trim()) && t.label.trim().length > 0)
      .map((t) => ({ code: t.code.trim(), label: t.label.trim().slice(0, 60) }));
    // De-dupe on code, and never let a tenant save an EMPTY list -- employees
    // must always have at least one assignable type.
    const seen = new Set<string>();
    const unique = cleaned.filter((t) => (seen.has(t.code) ? false : (seen.add(t.code), true)));
    if (unique.length > 0) next.employment_types = unique;
  }
  if (body.notifications && typeof body.notifications === "object") {
    const incoming = body.notifications as Partial<WfmConfig["notifications"]>;
    const notifications: Partial<WfmConfig["notifications"]> = {};
    for (const key of NOTIFICATION_KEYS) {
      if (typeof incoming[key] === "boolean") notifications[key] = incoming[key];
    }
    if (Object.keys(notifications).length > 0) {
      next.notifications = { ...DEFAULT_WFM_CONFIG.notifications, ...notifications };
    }
  }

  // Long-day push alert. after_hours is clamped rather than rejected: a
  // typo'd 0 or 99 would otherwise either buzz everyone constantly or never
  // fire, both silently.
  if (body.long_day_alert && typeof body.long_day_alert === "object") {
    const incoming = body.long_day_alert as { enabled?: unknown; after_hours?: unknown };
    const current = DEFAULT_WFM_CONFIG.long_day_alert;
    next.long_day_alert = {
      enabled: typeof incoming.enabled === "boolean" ? incoming.enabled : current.enabled,
      after_hours:
        typeof incoming.after_hours === "number" && Number.isFinite(incoming.after_hours)
          ? Math.min(24, Math.max(1, Math.round(incoming.after_hours * 2) / 2))
          : current.after_hours,
    };
  }

  // Break-overrun push alert. after_minutes is clamped the same way and for
  // the same reason as long_day_alert.after_hours; the custom message is
  // trimmed and length-capped because it becomes a push notification body,
  // where an unbounded string is simply truncated by the OS anyway.
  if (body.break_alert && typeof body.break_alert === "object") {
    const incoming = body.break_alert as { enabled?: unknown; after_minutes?: unknown; message?: unknown };
    const current = DEFAULT_WFM_CONFIG.break_alert;
    next.break_alert = {
      enabled: typeof incoming.enabled === "boolean" ? incoming.enabled : current.enabled,
      after_minutes:
        typeof incoming.after_minutes === "number" && Number.isFinite(incoming.after_minutes)
          ? Math.min(240, Math.max(5, Math.round(incoming.after_minutes)))
          : current.after_minutes,
      message: typeof incoming.message === "string" ? incoming.message.trim().slice(0, 160) : current.message,
    };
  }

  if (body.holiday_week_alert && typeof body.holiday_week_alert === "object") {
    const incoming = body.holiday_week_alert as { enabled?: unknown };
    next.holiday_week_alert = {
      enabled:
        typeof incoming.enabled === "boolean" ? incoming.enabled : DEFAULT_WFM_CONFIG.holiday_week_alert.enabled,
    };
  }

  // Alternate-Saturday rule. short_shift_id is a foreign id from the request
  // body, so it's verified against this tenant's own wfm_shifts before being
  // trusted (MULTI_TENANT_GUARDRAILS.md) -- both here and again by the
  // generator itself, since a shift can be deleted after this was saved.
  if (body.saturday_rule && typeof body.saturday_rule === "object") {
    const incoming = body.saturday_rule as { enabled?: unknown; short_shift_id?: unknown };
    let shiftId: string | null = null;
    if (typeof incoming.short_shift_id === "string" && incoming.short_shift_id) {
      const { data: shift } = await admin
        .from("wfm_shifts").select("id").eq("id", incoming.short_shift_id).eq("tenant_id", tenantId).maybeSingle();
      shiftId = shift ? (shift.id as string) : null;
    }
    next.saturday_rule = {
      enabled: typeof incoming.enabled === "boolean" ? incoming.enabled : DEFAULT_WFM_CONFIG.saturday_rule.enabled,
      short_shift_id: shiftId,
    };
  }

  // Project billing rates. A negative or non-finite number is dropped rather
  // than clamped: a rate is money, and a silently "fixed" rate would bill a
  // customer a figure nobody typed.
  if (body.costing && typeof body.costing === "object") {
    const incoming = body.costing as Partial<WfmCostingConfig>;
    const money = (v: unknown): number | undefined =>
      typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v * 100) / 100 : undefined;
    const costing: WfmCostingConfig = { ...DEFAULT_WFM_CONFIG.costing };
    const bill = money(incoming.default_bill_rate);
    if (bill !== undefined) costing.default_bill_rate = bill;
    const cost = money(incoming.default_cost_rate);
    if (cost !== undefined) costing.default_cost_rate = cost;
    if (typeof incoming.due_days === "number" && Number.isFinite(incoming.due_days)) {
      costing.due_days = Math.min(365, Math.max(0, Math.round(incoming.due_days)));
    }
    if (typeof incoming.auto_draft_monthly === "boolean") costing.auto_draft_monthly = incoming.auto_draft_monthly;
    if (incoming.rates_by_employment_type && typeof incoming.rates_by_employment_type === "object") {
      const byType: WfmCostingConfig["rates_by_employment_type"] = {};
      for (const [code, v] of Object.entries(incoming.rates_by_employment_type)) {
        if (!CODE_RE.test(code) || !v || typeof v !== "object") continue;
        const entry: { bill?: number; cost?: number } = {};
        const b = money((v as { bill?: unknown }).bill);
        const c = money((v as { cost?: unknown }).cost);
        if (b !== undefined && b > 0) entry.bill = b;
        if (c !== undefined && c > 0) entry.cost = c;
        if (Object.keys(entry).length > 0) byType[code] = entry;
      }
      costing.rates_by_employment_type = byType;
    }
    next.costing = costing;
  }

  const { data: current, error: readErr } = await admin.from("tenants").select("config").eq("id", tenantId).single();
  if (readErr) return NextResponse.json({ error: readErr.message }, { status: 500 });

  const currentConfig = (current?.config ?? {}) as TenantConfig;
  const currentWfm = (currentConfig.wfm ?? {}) as Partial<WfmConfig>;

  // Rules by employment type (docs/design/wfm-rules-by-type.md). Keyed by employment-type code; only custom rows are
  // kept. Codes the tenant does not have are dropped (also when a type is removed on the Rules tab in the same save),
  // and leave ids are verified against THIS tenant's leave types before they are stored.
  const typeRulesChanges: ChangeEntry[] = [];
  const configuredTypes = next.employment_types ?? currentWfm.employment_types ?? DEFAULT_WFM_CONFIG.employment_types;
  const knownCodes = new Set(configuredTypes.map((t) => t.code));
  const existingRules = (currentWfm.type_rules ?? {}) as Record<string, WfmTypeRules>;
  if (body.type_rules && typeof body.type_rules === "object") {
    const { data: leaveTypeRows } = await admin.from("wfm_leave_types").select("id, name").eq("tenant_id", tenantId);
    const leaveTypes = (leaveTypeRows ?? []) as { id: string; name: string }[];
    const leaveIds = new Set(leaveTypes.map((l) => l.id));
    const today = dateKeyInTz(new Date(), next.timezone ?? currentWfm.timezone ?? DEFAULT_WFM_CONFIG.timezone);
    const cleanedRules: Record<string, WfmTypeRules> = {};
    for (const [code, raw] of Object.entries(body.type_rules as Record<string, unknown>)) {
      if (!knownCodes.has(code) || !raw || typeof raw !== "object") continue;
      const incoming = raw as { leave?: unknown; week_off_days?: unknown };
      const draft: WfmTypeRules = {};
      if (incoming.leave && typeof incoming.leave === "object") {
        const leave: NonNullable<WfmTypeRules["leave"]> = {};
        for (const [leaveId, m] of Object.entries(incoming.leave as Record<string, unknown>)) {
          if (!leaveIds.has(leaveId) || !m || typeof m !== "object") continue;
          const mode = (m as { mode?: unknown }).mode;
          if (mode === "off" || mode === "unpaid") leave[leaveId] = { mode };
          else if (mode === "paid") {
            const n = (m as { paid_days_per_month?: unknown }).paid_days_per_month;
            if (typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 31) {
              leave[leaveId] = { mode: "paid", paid_days_per_month: Math.round(n * 2) / 2 };
            }
          }
        }
        draft.leave = leave;
      }
      // Empty is valid here (unlike the workspace list): it means no weekly off at all.
      if (Array.isArray(incoming.week_off_days) && incoming.week_off_days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)) {
        draft.week_off_days = [...new Set(incoming.week_off_days as number[])].sort();
      }
      // The date is the server's: a type's first custom rule starts today (tenant time) and later edits keep that
      // start, so saving never rewrites a past day or month.
      const kept = existingRules[code]?.effective_from;
      draft.effective_from = kept ?? today;
      const entry = cleanTypeEntry(draft);
      if (entry) cleanedRules[code] = entry;
    }
    next.type_rules = cleanedRules;
  } else if (next.employment_types) {
    const pruned = Object.fromEntries(Object.entries(existingRules).filter(([code]) => knownCodes.has(code)));
    if (Object.keys(pruned).length !== Object.keys(existingRules).length) next.type_rules = pruned;
  }
  if (next.type_rules) {
    const { data: lt } = await admin.from("wfm_leave_types").select("id, name").eq("tenant_id", tenantId);
    const names = (lt ?? []) as { id: string; name: string }[];
    const labelOf = (code: string) => configuredTypes.find((t) => t.code === code)?.label ?? code;
    for (const code of new Set([...Object.keys(existingRules), ...Object.keys(next.type_rules)])) {
      const before = existingRules[code];
      const after = next.type_rules[code];
      for (const c of diffTypeRules(labelOf(code), before, after, names)) {
        typeRulesChanges.push({ field: c.field, from: c.before, to: c.after });
      }
      if (after?.effective_from && after.effective_from !== before?.effective_from) {
        typeRulesChanges.push({ field: `${labelOf(code)} · Applies from`, from: before?.effective_from ?? null, to: after.effective_from });
      }
    }
  }

  const merged: TenantConfig = { ...currentConfig, wfm: { ...currentConfig.wfm, ...next } };

  const { error } = await admin.from("tenants").update({ config: merged }).eq("id", tenantId);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  // The login page's branding is cached (unstable_cache, 5 min) and carries
  // login_mode/face_login, so bust it now -- otherwise a just-toggled
  // "Face sign-in" or "Employee login" wouldn't reach the login screen until
  // the cache expired.
  revalidateTag("tenant-branding", { expire: 0 });

  // Audit: the rest of the workspace settings this save changed, and each employment-type rule as its own line.
  const { type_rules: _typeRules, ...otherNext } = next;
  const changes = [...diffForLog("wfm_settings", currentWfm as Record<string, unknown>, otherNext as Record<string, unknown>), ...typeRulesChanges];
  if (changes.length > 0) {
    const user = await getAuthUser();
    await logChange(admin, {
      tenantId, objectType: "wfm_settings", objectId: tenantId, objectLabel: "Workforce rules",
      action: "update", actorId: userId, actorEmail: user?.email ?? null, changes,
    });
  }

  return NextResponse.json({ ...DEFAULT_WFM_CONFIG, ...merged.wfm });
}
