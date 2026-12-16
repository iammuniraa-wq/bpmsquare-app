import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadOpportunity, loadOpportunityLines } from "@/lib/sales/opportunityServer";
import { loadTender } from "@/lib/tender/server";
import { tenantHasFeature } from "@/lib/tenant";
import { canViewWorkcenter, resolvePermissions } from "@/lib/permissions";
import { isUuid } from "./requests";
import type { DealLineLink } from "./dealLine";

export type DealCaller = { supabase: SupabaseClient; tenantId: string; userId: string; role: "admin" | "member" };

/** A standard (non-tender) deal an estimate may be linked to: the Pipeline module is on, the caller may see the Pipeline, and the deal is
 *  this workspace's. A tender deal has its own door (openTenderDealRequest) and is never let in here. Any miss is null. */
export async function standardDealFor(admin: SupabaseClient, who: DealCaller, opportunityId: string | undefined) {
  if (!opportunityId || !isUuid(opportunityId)) return null;
  if (!(await tenantHasFeature(who.supabase, who.tenantId, "pipeline"))) return null;
  if (!canViewWorkcenter(await resolvePermissions(who.supabase, who.tenantId, who.userId, who.role), "pipeline")) return null;
  const opp = await loadOpportunity(admin, who.tenantId, opportunityId);
  return opp && !(await loadTender(admin, who.tenantId, opportunityId)) ? opp : null;
}

/** The deal line named in the URL, only when the deal and the line both belong to THIS workspace (ids from the URL are never trusted). */
export async function verifiedDealLine(admin: SupabaseClient, who: DealCaller, opportunityId: string | undefined, lineId: string | undefined): Promise<DealLineLink | null> {
  if (!opportunityId || !lineId || !isUuid(lineId)) return null;
  if (!(await standardDealFor(admin, who, opportunityId))) return null;
  const lines = await loadOpportunityLines(admin, who.tenantId, opportunityId);
  const i = lines.findIndex((l) => l.id === lineId);
  return i < 0 ? null : { opportunityId, lineId, no: i + 1 };
}
