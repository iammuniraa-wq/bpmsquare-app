import { NextResponse, type NextRequest } from "next/server";
import { createAdminSupabase } from "@/lib/supabase-server";
import { cronSecretOk } from "@/lib/cronSecret";
import { runPerTenant } from "@/lib/cron/perTenant";
import { runZatcaDaily, zatcaTenants } from "@/lib/einvoicing/zatca/jobs";

// GET /api/connectors/cron/zatca-daily -- daily (vercel.json). Certificate expiry warnings to the admins at 30, 14, 7 and
// 0 days, once each; an expired certificate stops the unit until it is renewed.

export const maxDuration = 120;

export async function GET(request: NextRequest) {
  if (!cronSecretOk(request.headers.get("authorization"), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const admin = createAdminSupabase();
  const { pending, ids } = await zatcaTenants(admin);
  if (pending) return NextResponse.json({ ok: true, pending_migration: true });
  const { outcomes, notStarted } = await runPerTenant(ids, {
    job: "connector_zatca_daily", admin, idOf: (id) => id, budgetMs: 100_000, tenantMs: 30_000,
    run: (id) => runZatcaDaily(admin, id),
  });
  return NextResponse.json({ ok: outcomes.every((o) => o.ok), outcomes, notStarted: notStarted.length });
}
