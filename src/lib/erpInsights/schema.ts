import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isSchemaPending } from "@/lib/marketing/pending";

/** Has the owner run migration 0270 (the read-back tables)? Until then every surface says "Not connected" and nothing crashes. */
export async function readbackSchemaReady(admin: SupabaseClient, tenantId: string): Promise<boolean> {
  const { error } = await admin.from("erp_production_orders").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId);
  return !isSchemaPending(error);
}
