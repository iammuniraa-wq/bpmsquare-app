import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { unstable_cache } from "next/cache";
import type { TenantFeatures } from "@/lib/constants";
import { createAdminSupabase, getAuthUser } from "@/lib/supabase-server";
import { getUserRole } from "@/lib/tenant";
import { canViewWorkcenter, resolvePermissions } from "@/lib/permissions";
import { buildEiData, type BuildInput } from "./build";
import { insightsSettings } from "./pure";
import { readbackTag } from "./readback";
import { readTable } from "./rows";
import type { EiData, ErpInsightsAnalytics } from "./types";

// AnalyticsData.erpInsights: the figures of the D365 insights blocks, read from the read-back tables only (never from the ERP). Made once per workspace
// and cached for five minutes under a tenant-scoped key; the person-specific parts (may they see it, are they an admin) are decided outside the cache.

const CACHE_SECONDS = 300;

type Cached = Omit<EiData, "isAdmin" | "sample">;

async function connectorSettings(admin: SupabaseClient, tenantId: string) {
  const { data } = await admin.from("tenant_connectors").select("config").eq("tenant_id", tenantId).eq("connector_id", "dynamics365").maybeSingle();
  return insightsSettings((data?.config ?? {}) as Parameters<typeof insightsSettings>[0]);
}

/** Open orders per project about a week ago, from the daily snapshots (the newest one dated 6 to 14 days back). Empty while there is no history or the table is pending. */
async function openAWeekAgo(admin: SupabaseClient, tenantId: string, now: Date): Promise<Map<string, number | null>> {
  const day = (back: number) => new Date(now.getTime() - back * 86_400_000).toISOString().slice(0, 10);
  const { data, error } = await admin.from("project_kpi_snapshots").select("project_id, taken_on, orders_open")
    .eq("tenant_id", tenantId).gte("taken_on", day(14)).lte("taken_on", day(6)).order("taken_on", { ascending: false }).limit(5000);
  const out = new Map<string, number | null>();
  if (error) return out;
  for (const r of (data ?? []) as { project_id: string; orders_open: number | null }[]) if (!out.has(r.project_id)) out.set(r.project_id, r.orders_open);
  return out;
}

/** The rows the blocks are made from, read for this workspace only. A missing table (migration 0270 pending) reads as Not connected. */
export async function loadEiInput(admin: SupabaseClient, tenantId: string, now: Date): Promise<BuildInput> {
  const [settings, orders, reqs, states, projects] = await Promise.all([
    connectorSettings(admin, tenantId),
    readTable<{ project_id: string | null; order_ref: string; item_ref: string | null; status: string | null; due_date: string | null }>(admin, "erp_production_orders", "id, project_id, order_ref, item_ref, status, due_date", tenantId),
    readTable<{ project_id: string | null; item_ref: string | null; requested_date: string | null }>(admin, "erp_item_requirements", "id, project_id, item_ref, requested_date", tenantId),
    admin.from("project_erp_state").select("linked, last_ok_at, last_status, row_count, updated_at").eq("tenant_id", tenantId).eq("kind", "production"),
    admin.from("contract_projects").select("id, ref, name, erp_id, account_id, status").eq("tenant_id", tenantId).not("erp_id", "is", null).limit(2000),
  ]);
  const projectRows = ((projects.data ?? []) as { id: string; ref: string | null; name: string; erp_id: string | null; account_id: string | null; status: string }[]).filter((p) => p.erp_id && p.status !== "closed");
  // Rows of a project that is closed (or no longer linked) are not counted, whether or not the read-back has removed them yet.
  const liveIds = new Set(projectRows.map((p) => p.id));
  const inScope = <T extends { project_id: string | null }>(rows: T[]): T[] => rows.filter((r) => r.project_id === null || liveIds.has(r.project_id));
  const accountIds = [...new Set(projectRows.map((p) => p.account_id).filter((x): x is string => !!x))];
  const names = new Map<string, string>();
  if (accountIds.length) {
    const { data } = await admin.from("accounts").select("id, name").eq("tenant_id", tenantId).in("id", accountIds.slice(0, 500));
    for (const a of (data ?? []) as { id: string; name: string }[]) names.set(a.id, a.name);
  }
  const previousOpen = await openAWeekAgo(admin, tenantId, now);
  const input: BuildInput = {
    orders: inScope(orders.rows), reqs: inScope(reqs.rows), finished: settings.finished_statuses, now, sample: false, isAdmin: false, truncated: orders.truncated || reqs.truncated,
    projects: projectRows.map((p) => ({ id: p.id, ref: p.ref, name: p.name, erp_id: p.erp_id, customer: p.account_id ? names.get(p.account_id) ?? null : null })),
    states: states.error ? [] : ((states.data ?? []) as BuildInput["states"][number][]),
    previousOpen,
  };
  return input;
}

export async function loadEiData(admin: SupabaseClient, tenantId: string, now: Date): Promise<Cached> {
  const { isAdmin: _a, sample: _s, ...rest } = buildEiData(await loadEiInput(admin, tenantId, now));
  void _a; void _s;
  return rest;
}

const cachedFor = (tenantId: string) => unstable_cache(
  async (): Promise<Cached> => loadEiData(createAdminSupabase(), tenantId, new Date()),
  ["erp-insights", tenantId], { revalidate: CACHE_SECONDS, tags: [readbackTag(tenantId)] },
);

export async function erpInsightsForAnalytics(args: { tenantId: string; features: Partial<TenantFeatures> | null | undefined; isDemo: boolean }): Promise<ErpInsightsAnalytics> {
  if (args.features?.erp_insights !== true || args.features?.contract_projects !== true) return null;
  try {
    const user = await getAuthUser();
    const role = await getUserRole();
    if (!user || !role) return null;
    const admin = createAdminSupabase();
    const perms = await resolvePermissions(admin, args.tenantId, user.id, role);
    if (!canViewWorkcenter(perms, "contract_projects")) return null;
    const data = await cachedFor(args.tenantId)();
    return { ...data, isAdmin: role === "admin", sample: args.isDemo };
  } catch (e) {
    console.error("[analytics] D365 insights could not be read", e);
    return null;
  }
}
