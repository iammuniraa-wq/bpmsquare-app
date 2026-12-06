import { NextResponse, type NextRequest } from "next/server";
import { createAdminSupabase } from "@/lib/supabase-server";
import { deliverWebhook, type WebhookRow } from "@/lib/webhooks/dispatch";
import { isSchemaPending } from "@/lib/marketing/pending";
import { runPerTenant } from "@/lib/cron/perTenant";
import { readAllPages } from "@/lib/pagedRead";

export const maxDuration = 120;
const BUDGET_MS = 100_000;
const TENANT_MS = 25_000;
/** One delivery waits up to 10 s for the receiver, plus its own reads and writes. */
const MIN_LEFT_MS = 12_000;

type DueWebhook = WebhookRow & { last_delivery_at: string | null };

// GET /api/webhooks/cron — periodic Vercel cron (vercel.json).
// Drains every active webhook's change_log backlog and POSTs it, signed, to the
// registered URL. Platform-wide (a cron is not per-tenant); each webhook row
// carries its own tenant_id and the dispatcher filters every query by it.
//
// SCHEDULE CONSTRAINT: the Vercel account is on the Hobby plan, which allows
// at most 2 cron jobs and ONLY once-per-day schedules -- a more frequent
// schedule in vercel.json makes EVERY deployment fail config validation
// (this exact mistake stalled all deploys for 11h on 2026-08-15). Until the
// account moves to Pro, the cron runs daily; for near-real-time delivery,
// call this endpoint (with the CRON_SECRET bearer) from an external
// scheduler, or trigger a manual drain via the webhook "Test" flow.
export async function GET(request: NextRequest) {
  const auth = request.headers.get("authorization");
  if (!process.env.CRON_SECRET || auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const started = Date.now();
  const admin = createAdminSupabase();
  // Only Event webhooks are drained here; a Call webhook is fired by something (an award, a button, a Coverage route) and has
  // no cursor. Before migration 0202 there is no `kind` column and every row is an event, so the filter is dropped on 42703.
  const cols = "id, tenant_id, url, secret, object_types, cursor_ts, cursor_id, failure_count, last_delivery_at";
  const active = (eventsOnly: boolean) => readAllPages<DueWebhook>((from, to) => {
    const q = admin.from("webhooks").select(cols).eq("active", true);
    return (eventsOnly ? q.eq("kind", "event") : q).order("id").range(from, to);
  });
  let { data: webhooks, error } = await active(true);
  if (error && isSchemaPending(error)) ({ data: webhooks, error } = await active(false));
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const byTenant = new Map<string, DueWebhook[]>();
  for (const wh of webhooks ?? []) byTenant.set(wh.tenant_id, [...(byTenant.get(wh.tenant_id) ?? []), wh]);

  const results: { id: string; delivered: number; ok: boolean }[] = [];
  // One turn per workspace: its slow or broken receivers use up its own time only.
  await runPerTenant([...byTenant], {
    job: "webhooks",
    admin,
    idOf: ([tenantId]) => tenantId,
    budgetMs: BUDGET_MS,
    tenantMs: TENANT_MS,
    concurrency: 5,
    shouldStart: () => Date.now() - started < BUDGET_MS - MIN_LEFT_MS - 3_000,
    run: async ([, own], { deadline }) => {
      const due = [...own].sort((a, b) => (a.last_delivery_at ?? "").localeCompare(b.last_delivery_at ?? ""));
      for (const wh of due) {
        if (deadline - Date.now() < MIN_LEFT_MS) break;
        try {
          const r = await deliverWebhook(admin, wh);
          if (!r.skipped) results.push({ id: wh.id, delivered: r.delivered, ok: r.ok });
        } catch (e) {
          console.error(`webhooks: ${wh.id}: ${(e as Error).message}`);
          results.push({ id: wh.id, delivered: 0, ok: false });
        }
      }
    },
  });

  return NextResponse.json({ ok: true, processed: results.length, results });
}
