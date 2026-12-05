import { NextResponse, type NextRequest } from "next/server";
import { createAdminSupabase } from "@/lib/supabase-server";
import { cronSecretOk } from "@/lib/cronSecret";
import { runPerTenant } from "@/lib/cron/perTenant";
import { readWfmConfigStrict } from "@/lib/wfm/server";
import { shiftDayKey, workSessions } from "@/lib/wfm/hours";
import { openBreakMinutes, breakAlertBody } from "@/lib/wfm/breakAlert";
import { claimAlert, releaseAlert } from "@/lib/wfm/employeeAlerts";
import { sendToEmployee, pushConfigured } from "@/lib/wfm/push";
import type { PresenceKind } from "@/lib/wfm/types";


import { readAllPages } from "@/lib/pagedRead";
// Capped per route, not via vercel.json. That config carried
// "src/app/api/wfm/**": { maxDuration: 60 } from 2026-10-03 and it never
// took effect -- on 2026-10-07 these routes still ran the full 300s during a
// Supabase connectivity blip, while /api/wfm/summary, the one route with this
// export, stopped at 60. The glob matches directories, not source files. A
// hung request holds a Fluid instance other requests are sharing, so this
// bounds the blast radius as much as the bill.
export const maxDuration = 60;

// GET /api/wfm/cron/hours-alert — Vercel cron (vercel.json), every 15 min.
// Ran as a GitHub Actions workflow instead from 2026-09-04 to 2026-09-09 --
// the Hobby plan's two-cron-per-project cap made a third native cron reject
// the whole deployment. Moved back once the project was confirmed on Pro
// (100 crons/project, per-minute precision): see
// api/pricing/cron/retention/route.ts's header for the full reasoning.
//
// Two employee-facing push alerts, in one pass because they need exactly the
// same data (this tenant's active employees and their day's punches) and the
// same 15-minute cadence. Both reach the EMPLOYEE, not a supervisor -- the
// client's explicit ask for each:
//
//   1. LONG DAY (BIM, 2026-09-04) -- you have passed the tenant's worked-hours
//      threshold, punch out.
//   2. BREAK OVERRUN (BIM, 2026-09-10) -- your break has run past the tenant's
//      allowance. The real failure this catches is a forgotten break_end,
//      which otherwise keeps eating worked time until the day is closed.
//
// The route path stays /hours-alert even though it now does both: it is
// named in vercel.json and renaming it would drop the cron on deploy for no
// user-visible gain.
//
// Worked minutes are computed with the same workSessions() the timesheet and
// the monthly summary use -- the sum of a day's sessions, net of breaks per
// the tenant's own deduct_breaks setting. If the two ever disagreed, the
// alert would be arguing with the payslip.
//
// Deliberately narrow, all three noted rather than silent:
//   - only people currently checked IN are considered; someone who already
//     punched out needs no reminder.
//   - someone whose last punch was an OT kind is skipped: they are on
//     approved overtime, and telling them to go home would be wrong.
//   - one alert per employee per SHIFT-DAY (wfm_hours_alerts), so a job that
//     runs four times an hour does not buzz the same phone four times.

const LOOKBACK_HOURS = 36;

export async function GET(request: NextRequest) {
  if (!cronSecretOk(request.headers.get("authorization"), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!pushConfigured()) {
    // Not an error: a deployment without VAPID keys simply has no push.
    return NextResponse.json({ skipped: "push not configured" });
  }

  const admin = createAdminSupabase();
  const { data: tenants, error } = await admin
    .from("tenants")
    .select("id, slug")
    .contains("features", { wfm: true });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const now = new Date();
  const results: { tenant: string; alerted: number; breaks: number }[] = [];

  const { outcomes, notStarted } = await runPerTenant(tenants ?? [], {
    job: "wfm-hours-alert",
    idOf: (t) => t.id as string,
    admin,
    budgetMs: 50_000,
    tenantMs: 20_000,
    run: async (tenant, { deadline }) => {
      const config = await readWfmConfigStrict(admin, tenant.id as string);
      const longDay = config.long_day_alert;
      const breakCfg = config.break_alert;
      const longDayOn = !!longDay?.enabled && longDay.after_hours > 0;
      const breakOn = !!breakCfg?.enabled && breakCfg.after_minutes > 0;
      // Either alert alone is reason enough to load this tenant's day.
      if (!longDayOn && !breakOn) return;

      const thresholdMinutes = (longDay?.after_hours ?? 0) * 60;

      const [{ data: employees, error: empErr }, { data: shifts, error: shiftErr }, { data: events, error: evErr }] = await Promise.all([
        readAllPages((lo, hi) => admin
          .from("employees")
          .select("id, first_name, last_name, shift_id")
          .eq("tenant_id", tenant.id)
          .eq("status", "active").order("id", { ascending: true }).range(lo, hi)),
        admin.from("wfm_shifts").select("id, start_time, crosses_midnight").eq("tenant_id", tenant.id),
        readAllPages((lo, hi) => admin
          .from("wfm_presence_events")
          .select("employee_id, kind, ts")
          .eq("tenant_id", tenant.id)
          .is("superseded_by", null)
          .gte("ts", new Date(now.getTime() - LOOKBACK_HOURS * 3600_000).toISOString())
          .order("ts", { ascending: true }).order("id", { ascending: true }).range(lo, hi)),
      ]);

      const readErr = empErr ?? shiftErr ?? evErr;
      if (readErr) throw new Error(readErr.message);

      const shiftById = new Map((shifts ?? []).map((s) => [s.id as string, s]));
      const byEmployee = new Map<string, { kind: PresenceKind; ts: string }[]>();
      for (const e of events ?? []) {
        const id = e.employee_id as string;
        byEmployee.set(id, [...(byEmployee.get(id) ?? []), { kind: e.kind as PresenceKind, ts: e.ts as string }]);
      }

      let alerted = 0;
      let breakAlerted = 0;

      for (const emp of employees ?? []) {
        if (Date.now() > deadline) break; // the next run, in 15 minutes, carries on
        const evs = byEmployee.get(emp.id as string);
        if (!evs || evs.length === 0) continue;

        const shift = emp.shift_id ? shiftById.get(emp.shift_id as string) : null;
        const dayKey = shiftDayKey(now, config.timezone, shift ?? null);
        const today = evs.filter((e) => shiftDayKey(new Date(e.ts), config.timezone, shift ?? null) === dayKey);
        if (today.length === 0) continue;

        // ── Break overrun ───────────────────────────────────────────────────
        // Checked before the long-day guards below and independently of them:
        // an overlong break can happen an hour into a shift, nowhere near the
        // worked-hours threshold. openBreakMinutes returns null unless a break
        // is genuinely still open, so a normal closed break never fires.
        // One per employee per shift-day, like the long-day alert -- a second
        // long break the same day is deliberately not a second buzz.
        if (breakOn) {
          const onBreak = openBreakMinutes(today, now);
          if (onBreak !== null && onBreak >= breakCfg.after_minutes) {
            const claimed = await claimAlert(admin, tenant.id as string, emp.id as string, "break_overrun", dayKey);
            if (claimed) {
              const sent = await sendToEmployee(admin, tenant.id as string, emp.id as string, {
                title: "You're still on break",
                body: breakAlertBody(onBreak, breakCfg.message),
                url: "/wfm/me",
                tag: `break-${dayKey}`,
              });
              if (sent > 0) breakAlerted += 1;
              else await releaseAlert(admin, tenant.id as string, emp.id as string, "break_overrun", dayKey);
            }
          }
        }

        if (!longDayOn) continue;

        // Still on the clock? A closed day, or one that ended on an OT punch,
        // is not something to interrupt.
        const last = today[today.length - 1];
        if (last.kind === "check_out" || last.kind === "mobile_work_end" || last.kind === "business_trip_end") continue;
        if (last.kind === "ot_in" || last.kind === "ot_out") continue;

        const sessions = workSessions(today, now);
        if (sessions.length === 0) continue;
        const gross = sessions.reduce((t, s) => t + s.gross_minutes, 0);
        const breaks = sessions.reduce((t, s) => t + s.break_minutes, 0);
        const worked = config.deduct_breaks ? gross - breaks : gross;
        if (worked < thresholdMinutes) continue;

        // The unique index on (tenant_id, employee_id, day_key) is what actually
        // guarantees one alert per day -- claiming the row BEFORE sending means
        // two overlapping cron runs can't both push.
        const { error: claimErr } = await admin
          .from("wfm_hours_alerts")
          .insert({
            tenant_id: tenant.id,
            employee_id: emp.id,
            day_key: dayKey,
            worked_minutes: Math.round(worked),
          });
        if (claimErr) continue; // 23505 = already told them today

        const h = Math.floor(worked / 60);
        const m = Math.round(worked % 60);
        const sent = await sendToEmployee(admin, tenant.id as string, emp.id as string, {
          title: "Time to punch out",
          body: `You have worked ${h}h ${String(m).padStart(2, "0")}m today. Please punch out when you finish.`,
          url: "/wfm/me",
          tag: `long-day-${dayKey}`,
        });
        if (sent > 0) {
          alerted += 1;
        } else {
          // Nothing actually reached a device -- most commonly, this employee
          // has never opened /wfm/me and tapped "Turn on" for push yet (a push
          // subscription only exists after that explicit tap; a browser will
          // not let the server prompt for it). The claim above already marked
          // this shift-day "alerted" even though zero notifications went out --
          // release it so the NEXT run (15 minutes later) tries again, instead
          // of this employee silently never being told for the rest of the day
          // even if they enable push five minutes from now.
          await admin
            .from("wfm_hours_alerts")
            .delete()
            .eq("tenant_id", tenant.id)
            .eq("employee_id", emp.id)
            .eq("day_key", dayKey);
        }
      }

      if (alerted > 0 || breakAlerted > 0) {
        results.push({ tenant: tenant.slug as string, alerted, breaks: breakAlerted });
      }
    },
  });

  return NextResponse.json({ ok: true, results, failed: outcomes.filter((o) => !o.ok), notStarted });
}
