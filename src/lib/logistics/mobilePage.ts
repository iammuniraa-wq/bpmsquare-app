import "server-only";
import { requireFeature } from "@/lib/tenant";
import { canViewWorkcenter, resolvePermissions } from "@/lib/permissions";
import { requireTenantUser } from "@/lib/supabase-server";

/** The phone tasks this person's workcenters allow. */
export async function mobileTasks(): Promise<string[]> {
  await requireFeature("logistics");
  const { supabase, tenantId, userId, role } = await requireTenantUser();
  const perms = await resolvePermissions(supabase, tenantId, userId, role);
  return [
    ...(canViewWorkcenter(perms, "logistics_inbound") ? ["receive", "putaway"] : []),
    ...(canViewWorkcenter(perms, "logistics_outbound") ? ["pick", "pack"] : []),
    ...(canViewWorkcenter(perms, "logistics_stock") ? ["count"] : []),
  ];
}
