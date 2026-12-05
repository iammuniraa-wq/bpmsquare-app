import { NextResponse, type NextRequest } from "next/server";
import { createAdminSupabase } from "@/lib/supabase-server";
import { cronSecretOk } from "@/lib/cronSecret";
import { runPerTenant } from "@/lib/cron/perTenant";
import { readWfmConfigStrict } from "@/lib/wfm/server";
import { shiftDayKey } from "@/lib/wfm/hours";
import {
  holidayWeekWindow, holidayAppliesTo, holidayDigestBody, holidayDigestTitle,
} from "@/lib/wfm/holidayAlert";
import { claimAlert, releaseAlert } from "@/lib/wfm/employeeAlerts";
import { sendToEmployee, pushConfigured } from "@/lib/wfm/push";


// Capped per route, not via vercel.json. That config carried
// "src/app/api/wfm/**": { maxDuration: 60 } from 2026-10-03 and it never
// took effect -- on 2026-10-07 these routes still ran the full 300s during a
// Supabase connectivity blip, while /api/wfm/summary, the one route with this
// export, stopped at 60. The glob matches directories, not source files. A
// hung request holds a Fluid instance other requests are sharing, so this
// bounds the blast radius as much as the bill.
export const maxDuration = 120;

// GET /api/wfm/cron/holiday-week — Vercel cron (vercel.json), Mondays 03:00
// UTC (08:30 in Asia/Kolkata, the timezone every current WFM tenant runs).
//
// Client request (BIM, 2026-09-10): tell employees at the start of the week
// which holidays are coming, on their own phone.
//
// Reads the same wfm_holidays rows the monthly summary and the roster already
// use, so the digest can never announce a day the timesheet won't honour --
// including the 2nd-Saturday holidays the alternate-Saturday generator writes.
// Silent in a week with no holidays: a weekly "nothing this week" push is how
// people turn notifications off.

export async function GET(request: NextRequest) {
  if (!cronSecretOk(request.headers.get("authorization"), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!pushConfigured()) {
    return NextResponse.json({ skipped: "push not configured" });
  }

  const admin = createAdminSupabase();
  const { data: tenants, error } = await admin
    .from("tenants")
    .select("id, slug")
    .contains("features", { wfm: true });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const now = new Date();
  const results: { tenant: string; holidays: number; notified: number }[] = [];

  const { outcomes, notStarted } = await runPerTenant(tenants ?? [], {
    job: "wfm-holiday-week",
    idOf: (t) => t.id as string,
    admin,
    budgetMs: 100_000,
    tenantMs: 30_000,
    run: async (tenant, { deadline }) => {
      const config = await readWfmConfigStrict(admin, tenant.id as string);
      if (!config.holiday_week_alert?.enabled) return;

      // Today in the tenant's own timezone. No shift is passed on purpose: a
      // holiday is a calendar day for the whole workspace, not something that
      // shifts with one employee's night roster.
      const todayKey = shiftDayKey(now, config.timezone, null);
      const { from, to } = holidayWeekWindow(todayKey);

      const { data: holidays, error: holErr } = await admin
        .from("wfm_holidays")
        .select("date, name, applies_to")
        .eq("tenant_id", tenant.id)
        .gte("date", from)
        .lte("date", to)
        .order("date", { ascending: true });
      if (holErr) throw new Error(holErr.message);
      if (!holidays || holidays.length === 0) return;

      const { data: employees, error: empErr } = await admin
        .from("employees")
        .select("id, employment_type")
        .eq("tenant_id", tenant.id)
        .eq("status", "active");
      if (empErr) throw new Error(empErr.message);

      let notified = 0;

      for (const emp of employees ?? []) {
        if (Date.now() > deadline) break;
        // Holidays are per employment type, so two people can get genuinely
        // different digests for the same week -- and somebody whose types are
        // all filtered out gets nothing rather than an empty message.
        const mine = holidays
          .filter((h) => holidayAppliesTo(h.applies_to as string | null, emp.employment_type as string | null))
          .map((h) => ({ date: h.date as string, name: (h.name as string) || "Holiday" }));
        if (mine.length === 0) continue;

        // Claimed on the window's first day, so a re-run (or a retry) in the
        // same week can't send the digest twice.
        const claimed = await claimAlert(admin, tenant.id as string, emp.id as string, "holiday_week", from);
        if (!claimed) continue;

        const sent = await sendToEmployee(admin, tenant.id as string, emp.id as string, {
          title: holidayDigestTitle(mine.length),
          body: holidayDigestBody(mine),
          url: "/wfm/me",
          tag: `holiday-week-${from}`,
        });
        if (sent > 0) notified += 1;
        else await releaseAlert(admin, tenant.id as string, emp.id as string, "holiday_week", from);
      }

      if (notified > 0) {
        results.push({ tenant: tenant.slug as string, holidays: holidays.length, notified });
      }
    },
  });

  return NextResponse.json({ ok: true, results, failed: outcomes.filter((o) => !o.ok), notStarted });
}
