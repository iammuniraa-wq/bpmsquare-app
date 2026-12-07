import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { D365EntityConfig, D365ReadbackKey } from "@/lib/connectors/d365/types";
import { RUN_ROW_CAP, insightsSettings, parseWatermark, planRequests, scopeHash } from "./pure";

export type FirstLoadInfo = {
  percent: number;
  /** Rows already saved in the read-back table. */
  rows: number;
  /** The projects the current part covers (1-based, inclusive) out of the total; null while on the open-orders part. */
  projects: { from: number; to: number; total: number } | null;
  started_at: string;
  /** Rough minutes left, only once at least one whole part is done. */
  eta_min: number | null;
};

const TABLE = { production_orders: "erp_production_orders", item_requirements: "erp_item_requirements" } as const;
const GROUP = { production_orders: 20, item_requirements: 5 } as const;

/**
 * How far an unfinished first load has got, for the Resync row. null when nothing is in progress (never started or finished). It is the share of the
 * planned requests already read; the plan is rebuilt from this tenant's linked projects, the same way the read builds it.
 */
export async function firstLoadInfo(admin: SupabaseClient, tenantId: string, key: D365ReadbackKey, ec: D365EntityConfig | null | undefined, cfg: Parameters<typeof insightsSettings>[0], watermark: string | null, now: Date = new Date()): Promise<FirstLoadInfo | null> {
  const mark = parseWatermark(watermark);
  if (mark.kind !== "progress" || !ec) return null;
  const { data } = await admin.from("contract_projects").select("erp_id, status").eq("tenant_id", tenantId).not("erp_id", "is", null).limit(2000);
  const rows = ((data ?? []) as { erp_id: string | null; status: string }[]).filter((r) => r.erp_id && r.erp_id.trim() !== "");
  const covered = rows.filter((r) => r.status !== "closed");
  // A position made for another project list is not progress of this one: the next run starts again.
  if (mark.progress.scope && mark.progress.scope !== scopeHash(covered.map((r) => r.erp_id!.trim()))) return null;
  const s = insightsSettings(cfg);
  const { requests } = planRequests({ key, ec, projectIds: covered.map((r) => r.erp_id!.trim()), separator: s.item_separator, openFilter: s.open_filter });
  if (!requests.length) return null;
  // Inside a request the size is not known: the rows already read in it count as a growing share of one request, so a long request still moves the figure.
  const skip = /^\d+$/.test(mark.progress.last ?? "") ? Number(mark.progress.last) : 0;
  const within = skip / (skip + RUN_ROW_CAP);
  const req = mark.progress.req;
  const done = req + within;
  const percent = Math.max(0, Math.min(99, Math.floor((done / requests.length) * 100)));
  const g = GROUP[key];
  const total = covered.length;
  const projects = req * g < total ? { from: req * g + 1, to: Math.min((req + 1) * g, total), total } : null;
  const { count } = await admin.from(TABLE[key]).select("id", { count: "exact", head: true }).eq("tenant_id", tenantId);
  const elapsed = now.getTime() - Date.parse(mark.progress.passStart);
  const eta = req >= 1 && Number.isFinite(elapsed) && elapsed > 0 ? Math.max(1, Math.round((elapsed / done) * (requests.length - done) / 60_000)) : null;
  return { percent, rows: count ?? 0, projects, started_at: mark.progress.passStart, eta_min: eta };
}

export async function firstLoadPercent(admin: SupabaseClient, tenantId: string, key: D365ReadbackKey, ec: D365EntityConfig | null | undefined, cfg: Parameters<typeof insightsSettings>[0], watermark: string | null): Promise<number | null> {
  return (await firstLoadInfo(admin, tenantId, key, ec, cfg, watermark))?.percent ?? null;
}
