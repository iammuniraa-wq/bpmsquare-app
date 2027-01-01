import { NextResponse, type NextRequest } from "next/server";
import { cronSecretOk } from "@/lib/cronSecret";
import { createAdminSupabase } from "@/lib/supabase-server";
import { runPerTenant } from "@/lib/cron/perTenant";
import { drainQueue } from "@/lib/finance/post/queue";

// GET /api/cron/finance-post -- every 5 minutes (vercel.json). Posts the documents waiting in each Finance workspace's queue
// (design 6.1): only workspaces with a pending row, each in its own turn with its own time limit (runPerTenant).

export const maxDuration = 120;

export async function GET(request: NextRequest) {
  if (!cronSecretOk(request.headers.get("authorization"), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const admin = createAdminSupabase();
  // Which workspaces have something waiting; the queue table holds nothing for a workspace without books.
  const { data, error } = await admin.from("fin_queue").select("tenant_id").eq("status", "pending").limit(2000);
  if (error) return NextResponse.json({ ok: true, skipped: "finance tables not there" });
  const tenants = [...new Set(((data ?? []) as { tenant_id: string }[]).map((r) => r.tenant_id))];
  const { outcomes, notStarted } = await runPerTenant(tenants, {
    job: "finance-post", admin, idOf: (t) => t, budgetMs: 100_000, tenantMs: 45_000,
    run: (tenantId) => drainQueue(admin, tenantId, 200),
  });
  return NextResponse.json({ ok: true, workspaces: outcomes.length, failed: outcomes.filter((o) => !o.ok).length, notStarted: notStarted.length });
}
