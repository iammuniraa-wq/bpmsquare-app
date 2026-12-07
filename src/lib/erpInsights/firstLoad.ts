import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { D365EntityConfig, D365ReadbackKey } from "@/lib/connectors/d365/types";
import { insightsSettings, parseWatermark, planRequests, scopeHash } from "./pure";

/**
 * How far an unfinished first load has got, 0-99, for the Resync row. null when nothing is in progress (never started or finished). It is the share of the
 * planned requests already read; the plan is rebuilt from this tenant's linked projects, the same way the read builds it.
 */
export async function firstLoadPercent(admin: SupabaseClient, tenantId: string, key: D365ReadbackKey, ec: D365EntityConfig | null | undefined, cfg: Parameters<typeof insightsSettings>[0], watermark: string | null): Promise<number | null> {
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
  return Math.max(0, Math.min(99, Math.floor((mark.progress.req / requests.length) * 100)));
}
