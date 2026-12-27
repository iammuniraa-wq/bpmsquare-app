import { NextResponse, type NextRequest } from "next/server";
import { createAdminSupabase } from "@/lib/supabase-server";
import { requireWfm, requireWfmEmployee, getWfmConfig } from "@/lib/wfm/server";
import { resolveWfmScope } from "@/lib/wfm/scope";
import { getSupervisorEmails, sendWfmNotification } from "@/lib/wfm/notify";
import { ROUTES } from "@/lib/constants";
import { markObsoleteEmbeds } from "@/lib/wfm/obsolete";
import type { CorrectionIssue, PresenceKind } from "@/lib/wfm/types";
import { boundList, countOption, listBody, readListParams } from "@/lib/wfm/pagedList";

// Capped per route, not via vercel.json. That config carried
// "src/app/api/wfm/**": { maxDuration: 60 } from 2026-10-03 and it never
// took effect -- on 2026-10-07 these routes still ran the full 300s during a
// Supabase connectivity blip, while /api/wfm/summary, the one route with this
// export, stopped at 60. The glob matches directories, not source files. A
// hung request holds a Fluid instance other requests are sharing, so this
// bounds the blast radius as much as the bill.
export const maxDuration = 60;

const ISSUES: CorrectionIssue[] = [
  "missing_check_in", "missing_check_out",
  "missing_break_start", "missing_break_end",
  "wrong_time", "other",
];
const ISSUE_KIND: Partial<Record<CorrectionIssue, PresenceKind>> = {
  missing_break_start: "break_start",
  missing_break_end: "break_end",
  missing_check_in: "check_in",
  missing_check_out: "check_out",
};
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// GET /api/wfm/corrections — supervisors see the tenant queue (optionally
// ?status=pending); everyone else sees only their own requests.
export async function GET(request: NextRequest) {
  let ctx;
  try {
    ctx = await requireWfm();
  } catch (e: unknown) {
    const err = e as { status: number; message: string };
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  const { supabase, tenantId, employee, isSupervisor } = ctx;
  const status = request.nextUrl.searchParams.get("status");
  const lp = readListParams(request.nextUrl.searchParams, { pending: status === "pending" });
  const employeeIdParam = request.nextUrl.searchParams.get("employee_id");

  let query = supabase
    .from("wfm_correction_requests")
    .select(
      isSupervisor
        ? "*, employees(first_name, last_name, employee_code, status)"
        : "*",
      countOption(lp)
    )
    .eq("tenant_id", tenantId)
    .order("created_at", { ascending: false });

  if (!isSupervisor) {
    if (!employee) return NextResponse.json({ error: "No employee profile" }, { status: 403 });
    query = query.eq("employee_id", employee.id);
  } else {
    // A supervisor's queue is their own subtree, not the whole tenant: the
    // site(s) they run plus anything under supervisors reporting to them.
    const scope = await resolveWfmScope(ctx);
    if (!scope.unrestricted) query = query.in("employee_id", scope.employeeIds ?? []);
    if (employeeIdParam) query = query.eq("employee_id", employeeIdParam);
  }
  if (status === "pending" || status === "approved" || status === "rejected") {
    query = query.eq("status", status);
  }

  query = boundList(query, lp, "created_at", ["pending"]);

  const { data, error, count } = await query;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(listBody(markObsoleteEmbeds(data ?? []), count, lp));
}

// POST /api/wfm/corrections — an employee requests a correction to their
// own attendance. Never writes/edits a presence event itself (see §2) —
// only a supervisor approval does that, via PATCH .../corrections/[id].
export async function POST(request: NextRequest) {
  let ctx;
  try {
    ctx = await requireWfmEmployee();
  } catch (e: unknown) {
    const err = e as { status: number; message: string };
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  const { tenantId, employee } = ctx;

  const body = await request.json().catch(() => null);
  const { target_date, issue, proposed_ts, target_event_id, reason_text, recheck_request_id } = (body ?? {}) as {
    target_date?: string; issue?: string; proposed_ts?: string;
    target_event_id?: string; reason_text?: string; recheck_request_id?: string;
  };

  if (!target_date || !DATE_RE.test(target_date)) {
    return NextResponse.json({ error: "target_date (YYYY-MM-DD) is required" }, { status: 400 });
  }
  if (!issue || !ISSUES.includes(issue as CorrectionIssue)) {
    return NextResponse.json({ error: "Invalid issue" }, { status: 400 });
  }
  if (!reason_text?.trim()) {
    return NextResponse.json({ error: "reason_text is required" }, { status: 400 });
  }
  let kind = ISSUE_KIND[issue as CorrectionIssue];
  // Everything except "other" writes a real event on approval, so it needs a
  // time to write it at. Derived from the kind map rather than listed by hand,
  // so adding a further missing_* issue can't forget this.
  const needsTime = !!ISSUE_KIND[issue as CorrectionIssue] || issue === "wrong_time";
  if (needsTime && !proposed_ts) {
    return NextResponse.json({ error: "proposed_ts is required for this issue type" }, { status: 400 });
  }
  // wrong_time must name the punch it is correcting -- there is nothing to
  // move otherwise, which is how it used to be approvable while changing
  // nothing at all.
  if (issue === "wrong_time" && !target_event_id) {
    return NextResponse.json({ error: "Pick the punch you want corrected" }, { status: 400 });
  }

  const admin = createAdminSupabase();

  // A referenced event (wrong_time) must belong to this employee/tenant.
  let verifiedEventId: string | null = null;
  if (target_event_id) {
    const { data: event } = await admin
      .from("wfm_presence_events")
      .select("id, kind")
      .eq("id", target_event_id)
      .eq("tenant_id", tenantId)
      .eq("employee_id", employee.id)
      .maybeSingle();
    if (!event) return NextResponse.json({ error: "Unknown event" }, { status: 400 });
    verifiedEventId = event.id;
    // THE wrong_time FIX: the kind comes from the punch being corrected.
    // ISSUE_KIND only ever mapped the two missing_* issues, so wrong_time
    // left `kind` undefined -- and the approve path writes an event only when
    // kind AND proposed_ts are both present. The request therefore flipped to
    // "approved" while the wrong time stayed on the timesheet.
    if (issue === "wrong_time") kind = event.kind as PresenceKind;
  }

  // proposed_ts was previously accepted unparsed and unbounded: a correction
  // filed "for 10 Aug" could carry a timestamp in a different month, and the
  // supervisor's queue would still show 10 Aug. Bound it to a window around
  // the target date that is generous enough for a night shift (starting the
  // evening before, ending the following morning) and nothing more.
  const proposedMs = new Date(proposed_ts as string).getTime();
  if (needsTime && isNaN(proposedMs)) {
    return NextResponse.json({ error: "proposed_ts is not a valid timestamp" }, { status: 400 });
  }
  if (needsTime) {
    const dayStart = new Date(`${target_date}T00:00:00Z`).getTime();
    if (proposedMs < dayStart - 12 * 3600_000 || proposedMs > dayStart + 36 * 3600_000) {
      return NextResponse.json(
        { error: `That time isn't on ${target_date} — pick a time on the day you're correcting.` },
        { status: 400 }
      );
    }
  }

  const { data, error } = await admin
    .from("wfm_correction_requests")
    .insert({
      tenant_id: tenantId,
      employee_id: employee.id,
      target_date,
      target_event_id: verifiedEventId,
      requested_change: { issue, proposed_ts: proposed_ts || undefined, kind },
      reason_text: reason_text.trim(),
    })
    .select("*")
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  // If this correction was filed in response to a supervisor's recheck
  // flag, link the two so a supervisor reviewing the recheck can jump
  // straight to the fix the employee actually filed.
  if (recheck_request_id) {
    await admin
      .from("wfm_recheck_requests")
      .update({ linked_correction_id: data.id })
      .eq("id", recheck_request_id)
      .eq("tenant_id", tenantId)
      .eq("employee_id", employee.id);
  }

  const config = await getWfmConfig(admin, tenantId);
  if (config.notifications.correction_pending) {
    const empName = [employee.first_name, employee.last_name].filter(Boolean).join(" ");
    const emails = await getSupervisorEmails(admin, tenantId, employee.id);
    sendWfmNotification({
      sessionSupabase: ctx.supabase,
      tenantId,
      toEmails: emails,
      subject: `Correction request from ${empName} — ${target_date}`,
      text: `${empName} has requested a correction to their attendance on ${target_date}.\n\nReason: ${reason_text.trim()}`,
      link: { path: ROUTES.wfmCorrections, label: "Review it here" },
      relatedObjectType: "wfm_correction_requests",
      relatedObjectId: data.id,
      relatedObjectLabel: `${empName} — ${target_date}`,
    }).catch(() => {});
  }

  return NextResponse.json(data);
}
