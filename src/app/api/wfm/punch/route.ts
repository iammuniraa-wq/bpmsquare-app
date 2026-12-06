import { NextResponse, type NextRequest } from "next/server";
import { locationRequiredFor, selfieRequiredFor, LOW_ACCURACY_THRESHOLD_M } from "@/lib/wfm/punchRules";
import { createAdminSupabase } from "@/lib/supabase-server";
import { requireWfmEmployee, getWfmConfig, matchSite, zonedTimestamp } from "@/lib/wfm/server";
import { getSupervisorEmails, sendWfmNotification } from "@/lib/wfm/notify";
import { isWfhApprovedForDate } from "@/lib/wfm/advanceRequests";
import { isSecondSaturday } from "@/lib/wfm/saturdayRule";
import { phonePolicy, phoneAllows, hasStandingWfh, type RemoteMode } from "@/lib/wfm/selfService";
import { ROUTES } from "@/lib/constants";
import {
  applyPunch, isOtKind, isSessionStart, PUNCH_KIND_GROUP, PUNCH_KIND_LABEL,
  type PresenceKind, type WfmSite,
} from "@/lib/wfm/types";
import { computeDayHours, shiftDayKey, punchStateAt } from "@/lib/wfm/hours";
import { resolveProjectForPunch } from "@/lib/wfm/projectServer";


// Capped per route, not via vercel.json. That config carried
// "src/app/api/wfm/**": { maxDuration: 60 } from 2026-10-03 and it never
// took effect -- on 2026-10-07 these routes still ran the full 300s during a
// Supabase connectivity blip, while /api/wfm/summary, the one route with this
// export, stopped at 60. The glob matches directories, not source files. A
// hung request holds a Fluid instance other requests are sharing, so this
// bounds the blast radius as much as the bill.
export const maxDuration = 60;

const KINDS: PresenceKind[] = [
  "check_in", "check_out", "break_start", "break_end",
  "ot_in", "ot_out",
  "mobile_work_start", "mobile_work_end",
  "business_trip_start", "business_trip_end",
];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Offline punches sync late, so past timestamps are legitimate — but bound
// them so a wrong device clock can't write into the far past/future.
const MAX_PAST_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_FUTURE_MS = 5 * 60 * 1000;

// POST /api/wfm/punch — record one presence event. Idempotent on the
// client-generated event id (offline sync retries). Selfie is uploaded
// separately afterwards (POST /api/wfm/punch/selfie) so the punch itself
// is never blocked on a slow upload.
export async function POST(request: NextRequest) {
  let ctx;
  try {
    ctx = await requireWfmEmployee();
  } catch (e: unknown) {
    const err = e as { status: number; message: string };
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  const { supabase, tenantId, userId, employee } = ctx;

  if (!employee.consent_recorded_at) {
    return NextResponse.json({ error: "Consent required before punching" }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  if (!body) return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });

  const { id, kind, ts, geo } = body as {
    id?: string;
    kind?: PresenceKind;
    ts?: string;
    geo?: { lat?: number; lng?: number; accuracy_m?: number } | null;
  };

  if (!id || !UUID_RE.test(id)) {
    return NextResponse.json({ error: "id must be a client-generated UUID" }, { status: 400 });
  }
  if (!kind || !KINDS.includes(kind)) {
    return NextResponse.json({ error: "Invalid kind" }, { status: 400 });
  }
  const tsDate = ts ? new Date(ts) : new Date();
  if (isNaN(tsDate.getTime())) {
    return NextResponse.json({ error: "Invalid ts" }, { status: 400 });
  }
  const drift = Date.now() - tsDate.getTime();
  if (drift > MAX_PAST_MS || drift < -MAX_FUTURE_MS) {
    return NextResponse.json({ error: "ts out of acceptable range" }, { status: 400 });
  }

  const admin = createAdminSupabase();

  // Idempotency: if this event id already exists (offline retry), succeed
  // without re-validating — the original insert already did.
  const { data: existing } = await admin
    .from("wfm_presence_events")
    .select("id, kind, ts, site_id, within_geofence")
    .eq("id", id)
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (existing) {
    return NextResponse.json({ ok: true, duplicate: true, event: existing });
  }

  // Validate the transition against the employee's current state. Config and
  // shift are needed HERE (not just later) because the state applies the
  // shift-day boundary: a forgotten check-out must not carry "in" into the
  // next day, where it would reject the morning check-in and admit breaks
  // on a day with no check-in (see punchStateAt in lib/wfm/hours.ts).
  const [config, { data: shift }, { data: last }] = await Promise.all([
    getWfmConfig(admin, tenantId),
    employee.shift_id
      ? admin.from("wfm_shifts").select("name, start_time, grace_minutes, crosses_midnight").eq("id", employee.shift_id).eq("tenant_id", tenantId).maybeSingle()
      : Promise.resolve({ data: null }),
    admin
      .from("wfm_presence_events")
      .select("kind, ts")
      .eq("tenant_id", tenantId)
      .eq("employee_id", employee.id)
      .is("superseded_by", null)
      .order("ts", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  // Supervisor-managed workforce (client decision 2026-08-21): with employee
  // self-service off, this phone-punch endpoint is closed -- attendance is
  // captured only at the kiosk (its own route, unaffected). The UI already
  // hides the punch controls; this is the real gate, so a saved bookmark or
  // a direct POST can't punch from a phone either. Offline replays of a punch
  // made while self-service was still on stay accepted via the idempotency
  // short-circuit above (they never reach here).
  //
  // KAN-29: the workspace switch can be overridden per employee -- an admin
  // may let one named person punch from their phone (true) or pin one person
  // to the kiosk whatever the workspace says (false). Still enforced here, on
  // the server, from the employee row requireWfmEmployee() loaded for THIS
  // session -- nothing the request body says can raise it. A missing column
  // (migration 0126 pending) reads as null and falls back to the workspace
  // setting, i.e. exactly the pre-KAN-29 behaviour.
  //
  // KAN-29 part 2 (BIM, 2026-10-11): an allowed person can be limited to WHICH
  // remote working they do -- Work from home, a Site visit, or both. Then the
  // phone takes only those punches (plus breaks and overtime), never a plain
  // check in or out. Same function the punch screen is built from, so the
  // screen cannot offer a button this refuses.
  const policy = phonePolicy(employee.self_service_override, config.employee_self_service, employee.remote_mode);
  if (policy.kind === "kiosk_only") {
    return NextResponse.json(
      { error: "Punching from your phone is turned off — punch in and out at the office kiosk." },
      { status: 403 }
    );
  }
  if (!phoneAllows(policy, kind)) {
    const MODE_WORDS: Record<RemoteMode, string> = {
      wfh: "Work from home", site: "Site visit", both: "Work from home or Site visit",
    };
    const mode = policy.kind === "remote" ? policy.mode : "both";
    return NextResponse.json(
      { error: `Your phone is set up for ${MODE_WORDS[mode]}. Use that punch, or punch in and out at the office kiosk.` },
      { status: 403 }
    );
  }

  const state = punchStateAt(
    last ? { kind: last.kind as PresenceKind, ts: last.ts as string } : null,
    tsDate, config.timezone, shift
  );
  const next = applyPunch(state, kind);
  if (!next) {
    // Includes the client's "no OT between check-in and check-out" rule:
    // `ot` is only reachable from `out`, so ot_in while `in`/`break` lands here.
    return NextResponse.json(
      { error: `Cannot ${PUNCH_KIND_LABEL[kind].toLowerCase()} while ${state}`, state },
      { status: 409 }
    );
  }
  if (last && tsDate.getTime() <= new Date(last.ts).getTime()) {
    return NextResponse.json({ error: "Punch time predates your last punch" }, { status: 409 });
  }

  // An optional punch type this tenant hasn't switched on must be refused
  // server-side too -- the dropdown hides it, but the API is the real gate.
  const group = PUNCH_KIND_GROUP[kind];
  if (group && !config.punch_types[group]) {
    return NextResponse.json({ error: `${PUNCH_KIND_LABEL[kind]} is not enabled for this workspace` }, { status: 403 });
  }

  // WFH is the one optional punch type that needs advance approval, not just
  // the tenant switch above (owner decision 2026-09-09) -- OT stays punch-
  // first-approve-after as it always has (wfm_ot_sessions, below).
  const dayKey = shiftDayKey(tsDate, config.timezone, shift);
  // A standing Work from home permission from a supervisor REPLACES the daily
  // request (owner decision 2026-10-11) -- otherwise the supervisor would
  // approve the same person twice. Someone with no mode set still needs it.
  if (kind === "mobile_work_start" && !hasStandingWfh(policy) && !(await isWfhApprovedForDate(admin, tenantId, employee.id, dayKey))) {
    return NextResponse.json(
      { error: "Work from home isn't approved for today — request it from the Requests tab first." },
      { status: 403 }
    );
  }

  // 2nd Saturday of the month is a full holiday (owner decision 2026-09-09,
  // BIM) -- coming in and working it must go through OT approval, same as
  // any other day nobody was expected in. A LIVE date check, not a lookup
  // against whatever wfm_holidays row the generator may or may not have
  // written yet -- the gate can't be bypassed just because that row is late
  // or missing. Only session-STARTS are blocked; ot_in is exactly the path
  // this is meant to push people onto, and ending an already-open session
  // (check_out etc.) is never something to refuse.
  if (
    config.saturday_rule.enabled &&
    (kind === "check_in" || kind === "mobile_work_start" || kind === "business_trip_start") &&
    isSecondSaturday(dayKey, config.timezone)
  ) {
    return NextResponse.json(
      { error: "Today is the 2nd Saturday — a company holiday. Punch OT in if you're working today; your supervisor will need to approve it." },
      { status: 403 }
    );
  }

  const lat = typeof geo?.lat === "number" ? geo.lat : null;
  const lng = typeof geo?.lng === "number" ? geo.lng : null;
  const accuracy = typeof geo?.accuracy_m === "number" ? geo.accuracy_m : null;

  // off: no geofence check attempted at all -- every punch lands with no
  // site/flag, same as a tenant with zero sites configured today.
  let site: WfmSite | null = null;
  let within: boolean | null = null;
  if (config.geofence_mode !== "off") {
    const { data: siteRows } = await admin
      .from("wfm_sites")
      .select("id, name, lat, lng, radius_m, active")
      .eq("tenant_id", tenantId)
      .eq("active", true);
    const matched = matchSite((siteRows ?? []) as WfmSite[], lat, lng);
    site = matched.site;
    within = matched.within;
  }

  if (config.geofence_mode === "block" && within === false) {
    return NextResponse.json(
      { error: "You're outside every configured site's geofence — move closer and try again." },
      { status: 409 }
    );
  }

  // A punch with NO coordinates used to be the easiest way around
  // geofence_mode:"block" -- that check only rejects a punch it can prove is
  // outside (within === false), so a punch it can't place at all (within ===
  // null, because location was denied or unavailable) went straight through
  // with nothing but a no_location flag. Denying permission was therefore
  // strictly better, for anyone wanting to punch from home, than being
  // outside the fence.
  //
  // A tenant on "block" plainly did not mean "unless you switch GPS off", so
  // that mode now demands a fix. require_location demands one in every mode,
  // for a tenant that wants location recorded without fencing it.
  // Applies to shift punches AND breaks (locationRequiredFor); OT and
  // mobile/trip punches stay exempt — they happen off-site or after hours
  // where demanding a fix would strand people.
  if (lat == null && locationRequiredFor(kind) && (config.require_location || config.geofence_mode === "block")) {
    return NextResponse.json(
      { error: "Location is required for this punch. Turn on location for this site in your browser settings, then try again." },
      { status: 409 }
    );
  }

  const flags: Record<string, unknown> = {};
  // Stamped when the tenant's setting demanded a selfie for this kind. The
  // route cannot REJECT on a missing image -- the selfie is uploaded in a
  // second request, once this event exists to attach it to -- but stamping
  // the expectation makes "recorded without the photo it was supposed to
  // have" a findable condition afterwards (selfie_required && !selfie_path)
  // instead of being indistinguishable from a punch that never needed one.
  if (selfieRequiredFor(kind, config.selfie_mode)) flags.selfie_required = true;
  if (within === false) flags.outside_geofence = true;
  // Breaks are location-mandated now (see above), so a break that lands
  // without coordinates in a soft mode is flagged like any shift punch.
  if (lat == null && !isOtKind(kind)) flags.no_location = true;
  // A coordinate this coarse is a network/cell-tower fix, not real GPS --
  // matching it against a geofence or comparing it to another punch isn't
  // meaningful. Flagged rather than rejected: the employee did nothing
  // wrong, and refusing the punch over a device/OS setting they may not
  // control would be worse than recording an unreliable pin.
  if (accuracy != null && accuracy > LOW_ACCURACY_THRESHOLD_M) flags.low_accuracy = true;

  // Project costing (0104): stamped at insert, never recomputed on read, so
  // editing a roster row tomorrow cannot move yesterday's hours. Resolves to
  // null (unassigned) rather than failing -- attendance must never depend on
  // a costing lookup succeeding. See WFM_PROJECT_COSTING.md §4.
  const projectId = await resolveProjectForPunch(
    admin, tenantId, employee.id,
    dayKey,
    within ? site!.id : null,
    employee.shift_id ?? null
  );

  const { data: event, error } = await admin
    .from("wfm_presence_events")
    .insert({
      id,
      tenant_id: tenantId,
      employee_id: employee.id,
      ts: tsDate.toISOString(),
      kind,
      source: "web_selfie",
      site_id: within ? site!.id : null,
      project_id: projectId,
      geo_lat: lat,
      geo_lng: lng,
      geo_accuracy_m: accuracy,
      within_geofence: within,
      flags,
      created_by: userId,
    })
    .select("id, kind, ts, site_id, within_geofence")
    .single();

  if (error) {
    // 23505 = another retry of the same id won the race — idempotent success.
    if ((error as { code?: string }).code === "23505") {
      return NextResponse.json({ ok: true, duplicate: true, event: { id, kind, ts: tsDate.toISOString() } });
    }
    console.error("wfm punch insert failed:", error.message);
    return NextResponse.json({ error: "Could not record punch" }, { status: 500 });
  }

  // Closing an OT stretch creates its payable session row. Done here (at
  // punch time) rather than derived at read time because the session must
  // remember the day it STARTED on -- an OT stretch that runs past midnight
  // is one payable block, and re-deriving it from per-day event buckets
  // later would split it in two. Pending until a supervisor approves.
  if (kind === "ot_out") {
    const { data: openOt } = await admin
      .from("wfm_presence_events")
      .select("id, ts")
      .eq("tenant_id", tenantId)
      .eq("employee_id", employee.id)
      .eq("kind", "ot_in")
      .is("superseded_by", null)
      .lt("ts", tsDate.toISOString())
      .order("ts", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (openOt) {
      const startedAt = new Date(openOt.ts);
      const otMinutes = Math.max(0, Math.round((tsDate.getTime() - startedAt.getTime()) / 60000));
      const { error: otErr } = await admin.from("wfm_ot_sessions").insert({
        tenant_id: tenantId,
        employee_id: employee.id,
        ot_date: shiftDayKey(startedAt, config.timezone, shift),
        start_event_id: openOt.id,
        end_event_id: event.id,
        started_at: startedAt.toISOString(),
        ended_at: tsDate.toISOString(),
        minutes: otMinutes,
        status: "pending",
      });
      // 23505 = the unique index on end_event_id caught an offline-sync
      // replay of this same ot_out; the session already exists.
      if (otErr && (otErr as { code?: string }).code !== "23505") {
        console.error("wfm ot session insert failed:", otErr.message);
      }
    }
  }

  // Today's running total (tenant timezone): now − first check_in of today.
  const todayKey = dayKey;
  const dayStart = new Date(tsDate.getTime() - 36 * 60 * 60 * 1000).toISOString();
  const { data: recent } = await admin
    .from("wfm_presence_events")
    .select("kind, ts")
    .eq("tenant_id", tenantId)
    .eq("employee_id", employee.id)
    .is("superseded_by", null)
    .gte("ts", dayStart)
    .order("ts", { ascending: true });

  const todays = (recent ?? []).filter((e) => shiftDayKey(new Date(e.ts), config.timezone, shift) === todayKey);
  const hours = computeDayHours(todays as { kind: PresenceKind; ts: string }[], tsDate);

  // Late-arrival notification: only when a check_in is the shift-day's FIRST
  // session start, so a later break/check_out never re-fires it and coming to
  // the office after a field or trip start is not reported as late.
  if (
    config.notifications.late_arrival &&
    kind === "check_in" &&
    todays.filter((e) => isSessionStart(e.kind as PresenceKind)).length === 1
  ) {
    // Lateness is judged against the shift the employee was ROSTERED to for
    // this day, falling back to their standing one. Judging it against the
    // standing shift alone emailed the supervisor "late arrival" every night
    // for anyone rostered onto nights -- on time, by twelve hours.
    const { data: rosterToday } = await admin
      .from("wfm_roster_assignments")
      .select("shift_id, is_day_off")
      .eq("tenant_id", tenantId)
      .eq("employee_id", employee.id)
      .eq("date", todayKey)
      .maybeSingle();

    let expected: { name: string; start_time: string; grace_minutes: number } | null = shift ?? null;
    if (rosterToday?.is_day_off) {
      expected = null; // rostered off: arriving at all can't be "late"
    } else if (rosterToday?.shift_id) {
      const { data: rosteredShift } = await admin
        .from("wfm_shifts")
        .select("name, start_time, grace_minutes")
        .eq("id", rosterToday.shift_id)
        .eq("tenant_id", tenantId)
        .maybeSingle();
      if (rosteredShift) expected = rosteredShift;
    }

    if (expected) {
    const graceEnd = zonedTimestamp(todayKey, expected.start_time, config.timezone).getTime() + expected.grace_minutes * 60 * 1000;
    if (tsDate.getTime() > graceEnd) {
      const empName = [employee.first_name, employee.last_name].filter(Boolean).join(" ");
      getSupervisorEmails(admin, tenantId, employee.id).then((emails) =>
        sendWfmNotification({
          sessionSupabase: supabase,
          tenantId,
          toEmails: emails,
          subject: `Late arrival — ${empName}`,
          text: `${empName} checked in late on ${todayKey} (shift ${expected.name}, starts ${expected.start_time.slice(0, 5)}).`,
          link: { path: ROUTES.wfmLiveBoard, label: "View the live board" },
          relatedObjectType: "wfm_presence_events",
          relatedObjectId: event.id,
          relatedObjectLabel: `${empName} — ${todayKey}`,
        })
      ).catch(() => {});
    }
    }
  }

  return NextResponse.json({
    ok: true,
    event,
    state: next,
    site_name: within ? site!.name : null,
    within_geofence: within,
    running_minutes: config.deduct_breaks ? hours.net_minutes : hours.gross_minutes,
    break_minutes: hours.break_minutes,
  });
}
