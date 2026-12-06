import { NextResponse, type NextRequest } from "next/server";
import { createAdminSupabase } from "@/lib/supabase-server";
import { runTenant, tenantsToRun, type TenantResult } from "@/lib/marketing/journeys/runner";
import { runPerTenant, softDeadline } from "@/lib/cron/perTenant";

export const maxDuration = 300;
const BUDGET_MS = 270_000;
const NO_START_AFTER_MS = 230_000;
const TENANT_MS = 120_000;

// GET /api/marketing/cron/journeys -- every 5 minutes (vercel.json), CRON_SECRET bearer like the other crons.
// For each workspace that owns Marketing AND the platform-admin Journeys flag, least recently run first:
// enrol people from new events, then move due runs forward. Workspaces without the flag are never even
// read past the tenants list, so a flag that is off costs nothing. Each has its own turn (runPerTenant);
// no new workspace starts late in the run, and the rest go first on the next tick.

export async function GET(request: NextRequest) {
  const auth = request.headers.get("authorization");
  if (!process.env.CRON_SECRET || auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const started = Date.now();
  const admin = createAdminSupabase();
  const ids = await tenantsToRun(admin);
  const results: TenantResult[] = [];
  // One turn per workspace: a failing or slow one cannot take the others' time.
  const { outcomes } = await runPerTenant(ids, {
    job: "marketing_journeys",
    admin,
    idOf: (id) => id,
    budgetMs: BUDGET_MS,
    tenantMs: TENANT_MS,
    shouldStart: () => Date.now() - started < NO_START_AFTER_MS,
    waitingSince: (id) => String(ids.indexOf(id)).padStart(8, "0"),
    run: async (id, { deadline }) => { results.push(await runTenant(admin, id, { deadline: softDeadline(deadline, 20_000) })); },
  });
  return NextResponse.json({ ok: true, tenants: ids.length, ran: results.filter((r) => r.status === "ran").length, failed: outcomes.filter((o) => !o.ok).map((o) => o.id), results });
}
