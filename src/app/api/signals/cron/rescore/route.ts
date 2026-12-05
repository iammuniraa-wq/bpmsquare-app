import { NextResponse, type NextRequest } from "next/server";
import { createAdminSupabase } from "@/lib/supabase-server";
import { recomputeTenant } from "@/lib/signals/recompute";
import { runPerTenant, softDeadline } from "@/lib/cron/perTenant";
import { readAllPages } from "@/lib/pagedRead";

export const maxDuration = 60;
const BUDGET_MS = 50_000;
const TENANT_MS = 20_000;

// GET /api/signals/cron/rescore -- every few hours (vercel.json). For each tenant
// that owns Marketing AND the platform-admin flag buying_signals, rescore its
// accounts from the first-party events and store the result.
//
// Scales by bounding, not by hoping: each tenant has its own turn (runPerTenant),
// longest waiting first, with the attempt written down before the work; and inside
// a tenant the accounts least recently scored go first, so the next run carries on
// where this one stopped. A tenant without the flag is never selected: no flag, no work.
// Running it twice changes nothing the second time (see recompute.ts).

export async function GET(request: NextRequest) {
  const auth = request.headers.get("authorization");
  if (!process.env.CRON_SECRET || auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const admin = createAdminSupabase();
  type Tenant = { id: string; slug: string };
  const { data: tenants, error } = await readAllPages<Tenant>((from, to) =>
    admin.from("tenants").select("id, slug").contains("features", { marketing: true, buying_signals: true }).order("id").range(from, to));
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const list = tenants ?? [];

  // By the start of the last run, not its end: a run that was killed has no end and must not put its tenant first for ever.
  const lastRun = new Map<string, string>();
  await Promise.all(list.map(async (t) => {
    try {
      const { data } = await admin.from("signal_runs").select("started_at").eq("tenant_id", t.id).order("started_at", { ascending: false }).limit(1);
      lastRun.set(t.id, (data as { started_at: string | null }[] | null)?.[0]?.started_at ?? "");
    } catch (e) {
      console.error(`signals rescore: last run of ${t.id} unreadable: ${(e as Error).message}`);
    }
  }));

  const results: { tenant: string; scored?: number; stage_changes?: number; alerts?: number; partial?: boolean; error?: string }[] = [];
  const { outcomes } = await runPerTenant(list, {
    job: "signals_rescore",
    admin,
    idOf: (t) => t.id,
    budgetMs: BUDGET_MS,
    tenantMs: TENANT_MS,
    waitingSince: (t) => lastRun.get(t.id) ?? "",
    run: async (t, { deadline }) => {
      const r = await recomputeTenant(admin, t.id, { source: "cron", deadline: softDeadline(deadline, 5_000) });
      results.push({ tenant: t.slug, scored: r.scored, stage_changes: r.stageChanges, alerts: r.alerts, partial: r.partial, ...(r.error ? { error: r.error } : {}) });
    },
  });
  const slugOf = new Map(list.map((t) => [t.id, t.slug]));
  for (const o of outcomes) if (!o.ok) results.push({ tenant: slugOf.get(o.id) ?? o.id, error: o.error });
  return NextResponse.json({ ok: true, tenants: list.length, results });
}
