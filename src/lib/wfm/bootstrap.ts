import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { scopeEmployeeIds, type WfmScope } from "./scope";
import { markObsoleteEmbeds } from "./obsolete";
import { recentOrOpenFilter } from "./pagedList";

import { readAllPages } from "@/lib/pagedRead";
// Shared payload builders for the WFM screens' bootstrap data -- each one
// produces EXACTLY what the corresponding /api/wfm/* GET route returns, and
// is used by both that route (the client-side refresh path) and the page's
// server component (the initial render), same split as lib/wfm/meState.ts.
// This is what lets the supervisor pages paint real data on first load
// instead of an empty shell that fetches after hydration.
//
// All functions take the caller's SESSION client (RLS is the backstop) plus
// the explicit tenant filter (defense in depth per MULTI_TENANT_GUARDRAILS).
// The ones that embed the supervisor-shaped select (employee name joins)
// must only ever be called from supervisor-gated contexts -- every page
// using them sits behind requireWfmSupervisorPage, and every route behind
// requireWfmSupervisor / requireWfm's isSupervisor branch.

function orThrow<T>({ data, error }: { data: T | null; error: { message: string } | null }): T {
  if (error) throw new Error(error.message);
  return (data ?? []) as T;
}

export async function wfmEmployeesPayload(supabase: SupabaseClient, tenantId: string) {
  const [empRes, { data: memberships }, overrideRes, modeRes] = await Promise.all([
    readAllPages((lo, hi) => supabase
      .from("employees")
      .select(
        "id, employee_code, first_name, last_name, phone, status, valid_from, valid_to, employment_type, wfm_role, shift_id, site_id, supervisor_id, consent_recorded_at, custom_data, wfm_shifts(name), wfm_sites!site_id(name)"
      )
      .eq("tenant_id", tenantId)
      .order("employee_code").order("id", { ascending: true }).range(lo, hi)),
    readAllPages((lo, hi) => supabase
      .from("tenant_users")
      .select("employee_id, user_id")
      .eq("tenant_id", tenantId)
      .not("employee_id", "is", null).order("id", { ascending: true }).range(lo, hi)),
    // KAN-29, read on its own: while migration 0126 is pending this errors
    // (42703) and is ignored, so the screen -- and every other consumer of
    // this payload -- keeps working with every row reading as "inherit".
    readAllPages((lo, hi) => supabase.from("employees").select("id, self_service_override").eq("tenant_id", tenantId).order("id", { ascending: true }).range(lo, hi)),
    // KAN-29 part 2 (migration 0127), its OWN read for the same reason -- and
    // separate from the override read above, so a pending 0127 cannot also
    // blank the override column and make everyone read as "inherit".
    readAllPages((lo, hi) => supabase.from("employees").select("id, remote_mode").eq("tenant_id", tenantId).order("id", { ascending: true }).range(lo, hi)),
  ]);
  const employees = orThrow(empRes);
  const overrideById = new Map<string, boolean | null>(
    overrideRes.error
      ? []
      : ((overrideRes.data ?? []) as { id: string; self_service_override: boolean | null }[]).map((r) => [r.id, r.self_service_override])
  );
  const modeById = new Map<string, string | null>(
    modeRes.error
      ? []
      : ((modeRes.data ?? []) as { id: string; remote_mode: string | null }[]).map((r) => [r.id, r.remote_mode])
  );
  const linked = new Set((memberships ?? []).map((m) => m.employee_id));
  // Surface only the login User ID from custom_data (the rest of custom_data
  // isn't needed by this screen and needn't be shipped to the client).
  return employees.map(({ custom_data, ...e }) => ({
    ...e,
    self_service_override: overrideById.get(e.id) ?? null,
    remote_mode: (modeById.get(e.id) ?? null) as "wfh" | "site" | "both" | null,
    has_login: linked.has(e.id),
    login_username: ((custom_data ?? {}) as { login_username?: string }).login_username ?? null,
  }));
}

export async function wfmShiftsPayload(supabase: SupabaseClient, tenantId: string) {
  return orThrow(
    await supabase
      .from("wfm_shifts")
      .select("id, name, start_time, end_time, grace_minutes, is_night_shift, night_allowance_amount, crosses_midnight, active")
      .eq("tenant_id", tenantId)
      .order("start_time")
  );
}

export async function wfmSitesPayload(supabase: SupabaseClient, tenantId: string) {
  // The supervisor's name is joined in so the Sites screen can show WHO runs
  // each site without a second round-trip and without the client having to
  // resolve ids against the employee list itself.
  const sites = orThrow(
    await supabase
      .from("wfm_sites")
      .select("id, name, lat, lng, radius_m, active, created_at, supervisor_id, supervisor:employees!supervisor_id(first_name, last_name, employee_code)")
      .eq("tenant_id", tenantId)
      .order("name")
  );

  // Extra approvers (0124). Read separately and tolerantly rather than joined:
  // a pending 0124 must leave the Sites screen working exactly as it did
  // before the column existed, not 500 the whole tab (§3b).
  const { data: approverRows } = await supabase
    .from("wfm_site_approvers")
    .select("site_id, employee_id")
    .eq("tenant_id", tenantId);

  const bySite = new Map<string, string[]>();
  for (const row of approverRows ?? []) {
    const site = row.site_id as string;
    bySite.set(site, [...(bySite.get(site) ?? []), row.employee_id as string]);
  }

  return (sites ?? []).map((s) => ({ ...s, approver_ids: bySite.get(s.id as string) ?? [] }));
}

export async function wfmLeaveTypesPayload(supabase: SupabaseClient, tenantId: string) {
  // The limit columns arrive with 0109; until it is applied the select
  // falls back to the 0062 shape so the tab keeps working.
  let typesRes = await supabase.from("wfm_leave_types")
    .select("id, name, category, active, monthly_limit, paid_days_per_month, quota_period").eq("tenant_id", tenantId).order("name");
  if (typesRes.error && /monthly_limit|paid_days_per_month|quota_period/.test(typesRes.error.message)) {
    typesRes = (await supabase.from("wfm_leave_types").select("id, name, category, active").eq("tenant_id", tenantId).order("name")) as typeof typesRes;
  }
  const [{ data: quotas }, { data: records }, { data: requests }] = await Promise.all([
    supabase.from("wfm_leave_quotas").select("leave_type_id, annual_quota").eq("tenant_id", tenantId).is("employee_id", null),
    // Usage, so the settings screen can say "in use" and refuse a delete
    // honestly. Counted here rather than per row: one read each.
    readAllPages((lo, hi) => supabase.from("wfm_leave_records").select("leave_type_id").eq("tenant_id", tenantId).order("id", { ascending: true }).range(lo, hi)),
    readAllPages((lo, hi) => supabase.from("wfm_leave_requests").select("leave_type_id, status").eq("tenant_id", tenantId).order("id", { ascending: true }).range(lo, hi)),
  ]);
  const types = orThrow(typesRes) as { id: string; name: string; category: string; active: boolean; monthly_limit?: number | null; paid_days_per_month?: number | null; quota_period?: "year" | "month" | null }[];
  const quotaByType = new Map((quotas ?? []).map((q) => [q.leave_type_id, q.annual_quota]));
  const recordsByType = new Map<string, number>();
  for (const r of records ?? []) recordsByType.set(r.leave_type_id as string, (recordsByType.get(r.leave_type_id as string) ?? 0) + 1);
  const requestsByType = new Map<string, number>();
  const pendingByType = new Map<string, number>();
  for (const r of requests ?? []) {
    requestsByType.set(r.leave_type_id as string, (requestsByType.get(r.leave_type_id as string) ?? 0) + 1);
    if (r.status === "pending") pendingByType.set(r.leave_type_id as string, (pendingByType.get(r.leave_type_id as string) ?? 0) + 1);
  }
  return types.map((t) => ({
    ...t,
    monthly_limit: t.monthly_limit === undefined ? null : t.monthly_limit,
    paid_days_per_month: t.paid_days_per_month === undefined ? null : t.paid_days_per_month,
    quota_period: t.quota_period ?? "year",
    annual_quota: quotaByType.get(t.id) ?? 0,
    records_count: recordsByType.get(t.id) ?? 0,
    requests_count: requestsByType.get(t.id) ?? 0,
    pending_requests: pendingByType.get(t.id) ?? 0,
  }));
}

/** `scope` (from resolveWfmScope) narrows the rows to the caller's reporting
 * tree; omit it only where the caller is known to be unrestricted. */
export async function wfmLeaveRecordsPayload(
  supabase: SupabaseClient,
  tenantId: string,
  employeeId?: string | null,
  scope?: WfmScope,
  /** Leave out records that ended before this date (pagedList.historyCutoff); null/omitted = all. */
  since?: string | null
) {
  let query = supabase
    .from("wfm_leave_records")
    .select("id, employee_id, leave_type_id, date_from, date_to, half_day, remarks, created_at, employees(first_name, last_name, employee_code, status), wfm_leave_types(name, category)")
    .eq("tenant_id", tenantId)
    .order("date_from", { ascending: false });
  const scoped = scope ? scopeEmployeeIds(scope) : null;
  if (scoped) query = query.in("employee_id", scoped);
  if (employeeId) query = query.eq("employee_id", employeeId);
  if (since) query = query.or(recentOrOpenFilter("date_to", since));
  return markObsoleteEmbeds(orThrow(await query));
}

/** Supervisor-shaped select (includes employee identity join). */
export async function wfmLeaveRequestsPayload(
  supabase: SupabaseClient,
  tenantId: string,
  opts: { status?: string | null; employeeId?: string | null; scope?: WfmScope; since?: string | null } = {}
) {
  let query = supabase
    .from("wfm_leave_requests")
    .select("*, employees(first_name, last_name, employee_code, status, employment_type), wfm_leave_types(name, category)")
    .eq("tenant_id", tenantId)
    .order("created_at", { ascending: false });
  const scoped = opts.scope ? scopeEmployeeIds(opts.scope) : null;
  if (scoped) query = query.in("employee_id", scoped);
  if (opts.employeeId) query = query.eq("employee_id", opts.employeeId);
  if (opts.status) query = query.eq("status", opts.status);
  if (opts.since) query = query.or(recentOrOpenFilter("created_at", opts.since, ["pending"]));
  return markObsoleteEmbeds(orThrow(await query));
}

/** Supervisor-shaped select (includes employee identity join). */
export async function wfmCorrectionsPayload(
  supabase: SupabaseClient,
  tenantId: string,
  opts: { status?: string | null; employeeId?: string | null; since?: string | null } = {}
) {
  let query = supabase
    .from("wfm_correction_requests")
    .select("*, employees(first_name, last_name, employee_code, status)")
    .eq("tenant_id", tenantId)
    .order("created_at", { ascending: false });
  if (opts.employeeId) query = query.eq("employee_id", opts.employeeId);
  if (opts.status) query = query.eq("status", opts.status);
  if (opts.since) query = query.or(recentOrOpenFilter("created_at", opts.since, ["pending"]));
  return markObsoleteEmbeds(orThrow(await query));
}

/** Supervisor-shaped select (includes employee identity join). */
export async function wfmRecheckPayload(
  supabase: SupabaseClient,
  tenantId: string,
  opts: { status?: string | null; employeeId?: string | null; since?: string | null } = {}
) {
  let query = supabase
    .from("wfm_recheck_requests")
    .select("*, employees(first_name, last_name, employee_code, status)")
    .eq("tenant_id", tenantId)
    .order("created_at", { ascending: false });
  if (opts.employeeId) query = query.eq("employee_id", opts.employeeId);
  if (opts.status) query = query.eq("status", opts.status);
  if (opts.since) query = query.or(recentOrOpenFilter("created_at", opts.since, ["pending", "responded"]));
  return markObsoleteEmbeds(orThrow(await query));
}

export async function wfmRosterPayload(
  supabase: SupabaseClient,
  tenantId: string,
  from: string,
  to: string,
  employeeId?: string | null
) {
  const BASE =
    "id, employee_id, date, shift_id, site_id, is_day_off, note, " +
    "wfm_shifts(name, start_time, end_time, is_night_shift), wfm_sites(name), " +
    "employees(first_name, last_name, employee_code, status)";

  const run = (select: string) => {
    let q = supabase
      .from("wfm_roster_assignments")
      .select(select)
      .eq("tenant_id", tenantId)
      .gte("date", from)
      .lte("date", to)
      .order("date");
    if (employeeId) q = q.eq("employee_id", employeeId);
    return q;
  };

  // Project costing (0104) is attempted first and falls back on ANY error.
  // This payload is what the Roster page server-renders, so it must not be
  // able to fail on a database where 0104 hasn't run -- and equally must not
  // silently omit the project, which is how the Roster came to show a blank
  // Project column after a reload while the same data was present via the
  // API. One select or the other; never a half-populated row.
  const withProject = await run(`${BASE}, project_id, wfm_projects(name)`);
  if (!withProject.error) return markObsoleteEmbeds(withProject.data ?? []);
  return markObsoleteEmbeds(orThrow(await run(BASE)));
}
