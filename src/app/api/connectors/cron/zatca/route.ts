import { NextResponse, type NextRequest } from "next/server";
import { createAdminSupabase } from "@/lib/supabase-server";
import { cronSecretOk } from "@/lib/cronSecret";
import { runPerTenant, softDeadline } from "@/lib/cron/perTenant";
import { runZatcaQueue, zatcaTenants } from "@/lib/einvoicing/zatca/jobs";

// GET /api/connectors/cron/zatca -- every 5 minutes (vercel.json). Sends the documents that are due (retries with backoff,
// simplified invoices not yet reported) oldest counter first, and emails the admins once when a simplified invoice is
// within 6 hours of its 24-hour reporting deadline. Only workspaces with a connected ZATCA unit are looked at.

export const maxDuration = 300;
const BUDGET_MS = 250_000;
const TENANT_MS = 120_000;

export async function GET(request: NextRequest) {
  if (!cronSecretOk(request.headers.get("authorization"), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const admin = createAdminSupabase();
  const { pending, ids } = await zatcaTenants(admin);
  if (pending) return NextResponse.json({ ok: true, pending_migration: true });
  const { outcomes, notStarted } = await runPerTenant(ids, {
    job: "connector_zatca", admin, idOf: (id) => id, budgetMs: BUDGET_MS, tenantMs: TENANT_MS,
    run: (id, { deadline }) => runZatcaQueue(admin, id, { deadline: softDeadline(deadline, 15_000) }),
  });
  return NextResponse.json({ ok: outcomes.every((o) => o.ok), outcomes, notStarted: notStarted.length });
}
