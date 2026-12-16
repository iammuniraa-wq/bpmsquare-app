import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadOpportunity, loadOpportunityLines } from "@/lib/sales/opportunityServer";
import { isUuid } from "./requests";
import type { DealLineLink } from "./dealLine";

/** The deal line named in the URL, only when the deal and the line both belong to THIS workspace (ids from the URL are never trusted). */
export async function verifiedDealLine(admin: SupabaseClient, tenantId: string, opportunityId: string | undefined, lineId: string | undefined): Promise<DealLineLink | null> {
  if (!opportunityId || !lineId || !isUuid(opportunityId) || !isUuid(lineId)) return null;
  const opp = await loadOpportunity(admin, tenantId, opportunityId);
  if (!opp) return null;
  const lines = await loadOpportunityLines(admin, tenantId, opportunityId);
  const i = lines.findIndex((l) => l.id === lineId);
  return i < 0 ? null : { opportunityId, lineId, no: i + 1 };
}
