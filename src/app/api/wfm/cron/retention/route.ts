import { NextResponse, type NextRequest } from "next/server";
import { createAdminSupabase } from "@/lib/supabase-server";
import { cronSecretOk } from "@/lib/cronSecret";
import { runPerTenant } from "@/lib/cron/perTenant";
import { readWfmConfigStrict } from "@/lib/wfm/server";
import { retentionCutoff, isOwnSelfiePath } from "@/lib/wfm/retention";
import { readAllPages } from "@/lib/pagedRead";

// Capped per route, not via vercel.json. That config carried
// "src/app/api/wfm/**": { maxDuration: 60 } from 2026-10-03 and it never
// took effect -- on 2026-10-07 these routes still ran the full 300s during a
// Supabase connectivity blip, while /api/wfm/summary, the one route with this
// export, stopped at 60. The glob matches directories, not source files. A
// hung request holds a Fluid instance other requests are sharing, so this
// bounds the blast radius as much as the bill.
export const maxDuration = 120;

const BATCH = 100;

// GET /api/wfm/cron/retention — daily Vercel cron (vercel.json).
// Purges punch selfies past the tenant's configured
// selfie_retention_days. Scope is deliberately narrow, per spec §3:
//   - Presence EVENTS are retained indefinitely -- only selfie_path (the
//     file + its reference on the row) is purged; the event itself stays.
//   - Enrollment photos (employees.enrolled_photo_path) are a DIFFERENT
//     retention rule ("kept until employee deactivation + deletion
//     request") and are NOT touched by this job.
// Runs across every tenant with wfm enabled -- a cron is platform-wide, not
// per-tenant. It deletes, so a workspace whose settings cannot be read is
// skipped, never purged on the default period.
export async function GET(request: NextRequest) {
  if (!cronSecretOk(request.headers.get("authorization"), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const admin = createAdminSupabase();
  const { data: tenants, error } = await admin
    .from("tenants")
    .select("id, slug")
    .contains("features", { wfm: true });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const results: { tenant: string; purged: number; errors: number }[] = [];

  const { outcomes, notStarted } = await runPerTenant(tenants ?? [], {
    job: "wfm-retention",
    idOf: (t) => t.id as string,
    admin,
    budgetMs: 100_000,
    tenantMs: 45_000,
    run: async (tenant, { deadline }) => {
      const config = await readWfmConfigStrict(admin, tenant.id as string);
      const cutoff = retentionCutoff(config.selfie_retention_days, Date.now());

      const { data: stale, error: readErr } = await readAllPages((lo, hi) => admin
        .from("wfm_presence_events")
        .select("id, selfie_path")
        .eq("tenant_id", tenant.id)
        .not("selfie_path", "is", null)
        .lt("ts", cutoff).order("id", { ascending: true }).range(lo, hi));
      if (readErr) throw new Error(readErr.message);

      const rows = (stale ?? []) as { id: string; selfie_path: string }[];
      const own = rows.filter((r) => isOwnSelfiePath(r.selfie_path, tenant.id as string));
      let purged = 0;
      let errors = rows.length - own.length;
      for (let i = 0; i < own.length && Date.now() < deadline; i += BATCH) {
        const batch = own.slice(i, i + BATCH);
        const { error: removeErr } = await admin.storage.from("wfm").remove(batch.map((r) => r.selfie_path));
        if (removeErr) {
          errors += batch.length;
          continue;
        }
        const { error: updateErr } = await admin
          .from("wfm_presence_events")
          .update({ selfie_path: null })
          .in("id", batch.map((r) => r.id))
          .eq("tenant_id", tenant.id);
        if (updateErr) errors += batch.length;
        else purged += batch.length;
      }
      results.push({ tenant: tenant.slug as string, purged, errors });
    },
  });

  return NextResponse.json({ ok: true, results, failed: outcomes.filter((o) => !o.ok), notStarted });
}
