import "server-only";
import { requireFeature } from "@/lib/tenant";
import { requireWorkcenterView } from "@/lib/permissions";
import { requireTenantUser } from "@/lib/supabase-server";

/** The gate of every Logistics stock screen. */
export async function stockPage() {
  await requireFeature("logistics");
  await requireWorkcenterView("logistics_stock");
  return requireTenantUser();
}

/** The gate of the inbound screens. */
export async function inboundPage() {
  await requireFeature("logistics");
  await requireWorkcenterView("logistics_inbound");
  return requireTenantUser();
}

/** The gate of the outbound screens. */
export async function outboundPage() {
  await requireFeature("logistics");
  await requireWorkcenterView("logistics_outbound");
  return requireTenantUser();
}
