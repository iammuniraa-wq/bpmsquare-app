import { NextResponse, type NextRequest } from "next/server";
import { createAdminSupabase } from "@/lib/supabase-server";
import { pricingRetentionDays, retentionCutoff } from "@/lib/pricing/documents";
import type { TenantConfig } from "@/lib/constants";
import { runPerTenant } from "@/lib/cron/perTenant";
import { readAllPages } from "@/lib/pagedRead";

export const maxDuration = 120;

// GET /api/pricing/cron/retention — daily purge of stored pricing contexts
// past each tenant's config.pricing.retention_days (default 180). Vercel
// cron (vercel.json) -- was a GitHub Actions workflow until 2026-09-09,
// back when the Hobby plan's two-cron-per-project cap meant a third native
// cron got the whole deployment rejected. Now on Pro (100 crons/project,
// per-minute precision as of Vercel's Jan-2026 change), no reason not to
// run it natively; that also drops the GitHub Actions repo secret and its
// own "best-effort, can silently stop after 60 days" schedule as failure
// modes. Vercel auto-sends `Authorization: Bearer $CRON_SECRET` on every
// invocation, matching the check below with no code change needed.
//
// Platform-wide by nature; every delete is tenant-scoped. Simulation replays
// of a purged document keep their own row -- replay_of is ON DELETE SET NULL.
export async function GET(request: NextRequest) {
  const auth = request.headers.get("authorization");
  if (!process.env.CRON_SECRET || auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const admin = createAdminSupabase();
  type Tenant = { id: string; slug: string; config: TenantConfig | null };
  const { data: tenants, error } = await readAllPages<Tenant>((from, to) =>
    admin.from("tenants").select("id, slug, config").contains("features", { pricing_engine: true }).order("id").range(from, to));
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const results: { tenant: string; days: number; purged: number; error?: string }[] = [];
  const { outcomes } = await runPerTenant(tenants ?? [], {
    job: "pricing_retention",
    admin,
    idOf: (t) => t.id,
    budgetMs: 100_000,
    tenantMs: 30_000,
    run: async (tenant) => {
      const days = pricingRetentionDays(tenant.config);
      const cutoff = retentionCutoff(days);
      const { data, error: delErr } = await admin
        .from("pricing_documents")
        .delete()
        .eq("tenant_id", tenant.id)
        .lt("created_at", cutoff)
        .select("id");
      results.push({ tenant: tenant.slug, days, purged: data?.length ?? 0, ...(delErr ? { error: delErr.message } : {}) });
    },
  });
  const slugOf = new Map((tenants ?? []).map((t) => [t.id, t.slug]));
  for (const o of outcomes) if (!o.ok) results.push({ tenant: slugOf.get(o.id) ?? o.id, days: 0, purged: 0, error: o.error });

  return NextResponse.json({ ok: true, results });
}
