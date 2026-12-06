import { NextResponse, type NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminSupabase } from "@/lib/supabase-server";
import { cronSecretOk } from "@/lib/cronSecret";
import { runPerTenant, softDeadline } from "@/lib/cron/perTenant";
import { readAllPages } from "@/lib/pagedRead";
import { entityConfig, scheduleOf } from "@/lib/connectors/sap_s4/catalog";
import { runSapPull } from "@/lib/connectors/sap_s4/server";
import { followUpSapOrders, hasSentSapOrders } from "@/lib/connectors/sap_s4/orders";
import { SAP_CONNECTOR_ID, SAP_ENTITY_KEYS, type SapConfig } from "@/lib/connectors/sap_s4/types";

// GET /api/connectors/cron/sap_s4 -- hourly (vercel.json). Runs every workspace whose SAP S/4HANA connection is
// scheduled: "hourly" on every run, "daily" on the 02:00 UTC run. Each workspace has its own turn (runPerTenant): its
// own errors, its own time limit down to the HTTP calls, longest waiting first (the daily run keeps its own queue).
// Whatever a turn does not finish continues next time from its position.

export const maxDuration = 300;
const BUDGET_MS = 270_000;
const NO_START_AFTER_MS = 230_000;
const TENANT_MS = 150_000;

type Result = { tenant: string; entity: string; error?: string | null; counts?: unknown };
type ConnectorRow = { tenant_id: string; config: unknown };

async function runWorkspace(admin: SupabaseClient, tenantId: string, cfg: SapConfig, a: { daily: boolean; deadline: number; hardDeadline: number; results: Result[] }): Promise<void> {
  const run = { trigger: "schedule" as const, userId: null, deadline: a.deadline, hardDeadline: a.hardDeadline };
  for (const entity of SAP_ENTITY_KEYS) {
    if (Date.now() > a.deadline) return;
    if (!entityConfig(cfg, entity).enabled) continue;
    const schedule = scheduleOf(cfg, entity);
    if (schedule === "off" || (schedule === "daily" && !a.daily)) continue;
    const res = await runSapPull(admin, tenantId, entity, run);
    a.results.push({ tenant: tenantId, entity, error: res.error, counts: res.counts });
  }
  // After the pulls: sales orders that are not finished get their deliveries and billing documents (and, with the pull off, their
  // status) read again. A bounded batch per workspace, oldest check first. It runs when the Sales orders pull is on and due, or when an
  // order made here has been accepted by SAP and is waiting for its status to come back.
  if (Date.now() > a.deadline) return;
  const so = entityConfig(cfg, "sales_orders");
  const soSchedule = scheduleOf(cfg, "sales_orders");
  const pullDue = so.enabled === true && soSchedule !== "off" && (soSchedule === "hourly" || a.daily);
  if (pullDue || (await hasSentSapOrders(admin, tenantId))) {
    const fu = await followUpSapOrders(admin, tenantId, { deadline: a.deadline, hardDeadline: a.hardDeadline });
    a.results.push({ tenant: tenantId, entity: "sales_orders_follow_up", error: fu.skipped, counts: fu });
  }
}

export async function GET(request: NextRequest) {
  if (!cronSecretOk(request.headers.get("authorization"), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const started = Date.now();
  const admin = createAdminSupabase();
  const { data: rows, error } = await readAllPages<ConnectorRow>((from, to) =>
    admin.from("tenant_connectors").select("tenant_id, config").eq("connector_id", SAP_CONNECTOR_ID).order("tenant_id").range(from, to));
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const daily = new Date().getUTCHours() === 2;
  const results: Result[] = [];
  const { outcomes, notStarted } = await runPerTenant((rows ?? []).filter((r) => (r.config as SapConfig | null)?.auth_mode), {
    job: daily ? "connector_sap_daily" : "connector_sap_hourly",
    admin,
    idOf: (r) => r.tenant_id,
    budgetMs: BUDGET_MS,
    tenantMs: TENANT_MS,
    shouldStart: () => Date.now() - started < NO_START_AFTER_MS,
    run: (r, { deadline }) => runWorkspace(admin, r.tenant_id, r.config as SapConfig, {
      daily, deadline: softDeadline(deadline, 20_000), hardDeadline: softDeadline(deadline, 5_000), results,
    }),
  });
  for (const o of outcomes) if (!o.ok) results.push({ tenant: o.id, entity: "*", error: o.error });
  return NextResponse.json({ ok: true, results, notStarted: notStarted.length });
}
