import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { TenantConfig } from "@/lib/constants";
import { unknownWorkspaceMembers } from "@/lib/sales/opportunityMembers";

/** The error text when a buyer or legal entity from a request body is not this workspace's, else null. */
export async function poLinkProblem(
  db: SupabaseClient,
  tenantId: string,
  config: Partial<TenantConfig> | null | undefined,
  patch: Record<string, unknown>,
): Promise<string | null> {
  const buyer = patch.buyer_id;
  if (typeof buyer === "string" && (await unknownWorkspaceMembers(db, tenantId, [buyer])).length > 0) {
    return "The buyer is not a member of this workspace";
  }
  const entity = patch.entity_id;
  if (typeof entity === "string" && !(config?.entities ?? []).some((e) => e.id === entity)) {
    return "That legal entity does not exist";
  }
  return null;
}
