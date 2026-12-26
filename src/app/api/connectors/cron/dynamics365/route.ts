import { NextResponse, type NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminSupabase } from "@/lib/supabase-server";
import { runPerTenant, softDeadline } from "@/lib/cron/perTenant";
import { readAllPages } from "@/lib/pagedRead";
import { CONNECTOR_ID, lastWatermark, runPull, runPushFenceProjects } from "@/lib/connectors/d365/server";
import { entityConfig } from "@/lib/connectors/d365/catalog";
import { followUpOrders, hasSentOrders } from "@/lib/connectors/d365/orders";
import { readPurchaseOrders } from "@/lib/connectors/d365/purchaseOrders";
import { D365_ENTITY_KEYS, isReadbackKey, type D365Config } from "@/lib/connectors/d365/types";
import { DAILY_HOUR_UTC, dailyDueSince, readbackSchedule, turnOrder, type RunLite } from "@/lib/erpInsights/schedule";

// GET /api/connectors/cron/dynamics365 -- hourly (vercel.json). Runs every
// tenant whose Dynamics 365 connector is scheduled: "hourly" on every run,
// "daily" from the 02:00 UTC run on: what that turn does not reach or finish
// goes on in the next hourly one (turnOrder). Each workspace has its own turn (runPerTenant):
// its own errors, its own time limit down to the HTTP calls, longest waiting
// first (the daily run keeps its own queue). Customers go first so contacts and
// projects can link to them; the sales orders follow-up (invoices of open
// orders) runs last. Whatever a turn does not finish continues next time from
// its watermark.

export const maxDuration = 300;
const BUDGET_MS = 270_000;
const NO_START_AFTER_MS = 230_000;
const TENANT_MS = 150_000;

type Result = { tenant: string; entity: string; error?: string | null; counts?: unknown };
type ConnectorRow = { tenant_id: string; config: unknown };

async function runWorkspace(admin: SupabaseClient, tenantId: string, cfg: D365Config, a: { deadline: number; hardDeadline: number; results: Result[] }): Promise<void> {
  const run = { trigger: "schedule" as const, userId: null, deadline: a.deadline, hardDeadline: a.hardDeadline };
  const since = dailyDueSince(new Date());
  // Unreadable: every nightly entity then looks due, so only the nightly hour may run them, as before.
  const { data: recent, error: recentError } = await admin.from("connector_sync_runs").select("entity, status, started_at, watermark")
    .eq("tenant_id", tenantId).eq("connector_id", CONNECTOR_ID).gte("started_at", since).order("started_at", { ascending: false }).limit(1000);
  const nightlyHour = new Date().getUTCHours() === DAILY_HOUR_UTC;
  const entities: { key: (typeof D365_ENTITY_KEYS)[number]; schedule: "off" | "hourly" | "daily" }[] = [];
  for (const entity of D365_ENTITY_KEYS) {
    const ec = entityConfig(cfg, entity);
    if (!ec?.enabled) continue;
    // The middleware page sets a schedule per entity; without one the
    // connector-wide schedule applies, exactly as before.
    // The read-back entities default to the nightly run, and keep going hourly only while their first load is unfinished.
    const schedule = isReadbackKey(entity) ? readbackSchedule(ec.schedule, cfg.schedule, await lastWatermark(admin, tenantId, entity)) : ec.schedule ?? cfg.schedule;
    if (schedule === "daily" && recentError && !nightlyHour) continue;
    entities.push({ key: entity, schedule: schedule ?? "off" });
  }
  for (const entity of turnOrder(entities, (recent ?? []) as RunLite[])) {
    if (Date.now() > a.deadline) return;
    const res = entity === "fence_projects"
      ? await runPushFenceProjects(admin, tenantId, run)
      : await runPull(admin, tenantId, entity, run);
    a.results.push({ tenant: tenantId, entity, error: res.error, counts: res.counts });
  }
  // Finance & Operations purchase orders, nightly, for a workspace that has Purchasing. Bounded by its own window and row cap.
  if (nightlyHour && cfg.product === "fo" && cfg.schedule !== "off" && Date.now() <= a.deadline) {
    const { data: t } = await admin.from("tenants").select("features").eq("id", tenantId).maybeSingle();
    if ((t?.features as { purchasing?: boolean } | null)?.purchasing) {
      const po = await readPurchaseOrders(admin, tenantId, { deadline: a.deadline, hardDeadline: a.hardDeadline });
      a.results.push({ tenant: tenantId, entity: "purchase_orders", error: po.error, counts: { added: po.added, updated: po.updated, skipped: po.skipped } });
    }
  }
  // After the pulls: sales orders that are not finished get their invoices (and, with the pull off, their status) read
  // again. A bounded batch per workspace, oldest check first. It runs when the Sales orders pull is on and due, or when
  // an order made here has been accepted by the ERP and is waiting for its status to come back.
  if (cfg.product !== "dataverse" || Date.now() > a.deadline) return;
  const so = entityConfig(cfg, "sales_orders");
  const soSchedule = so?.schedule ?? cfg.schedule;
  const pullDue = so?.enabled === true && soSchedule !== "off" && (soSchedule === "hourly" || nightlyHour);
  if (pullDue || (await hasSentOrders(admin, tenantId))) {
    const fu = await followUpOrders(admin, tenantId, { deadline: a.deadline, hardDeadline: a.hardDeadline });
    a.results.push({ tenant: tenantId, entity: "sales_orders_follow_up", error: fu.skipped, counts: fu });
  }
}

export async function GET(request: NextRequest) {
  const auth = request.headers.get("authorization");
  if (!process.env.CRON_SECRET || auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const started = Date.now();
  const admin = createAdminSupabase();
  const { data: rows, error } = await readAllPages<ConnectorRow>((from, to) =>
    admin.from("tenant_connectors").select("tenant_id, config").eq("connector_id", CONNECTOR_ID).order("tenant_id").range(from, to));
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const daily = new Date().getUTCHours() === DAILY_HOUR_UTC;
  const results: Result[] = [];
  const { outcomes, notStarted } = await runPerTenant((rows ?? []).filter((r) => (r.config as D365Config | null)?.product), {
    job: daily ? "connector_d365_daily" : "connector_d365_hourly",
    admin,
    idOf: (r) => r.tenant_id,
    budgetMs: BUDGET_MS,
    tenantMs: TENANT_MS,
    shouldStart: () => Date.now() - started < NO_START_AFTER_MS,
    run: (r, { deadline }) => runWorkspace(admin, r.tenant_id, r.config as D365Config, {
      deadline: softDeadline(deadline, 20_000), hardDeadline: softDeadline(deadline, 5_000), results,
    }),
  });
  for (const o of outcomes) if (!o.ok) results.push({ tenant: o.id, entity: "*", error: o.error });
  return NextResponse.json({ ok: true, results, notStarted: notStarted.length });
}
