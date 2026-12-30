import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

/** Switching bins on needs a receiving bin; reuse the one made earlier. */
export async function ensureReceivingBin(db: SupabaseClient, tenantId: string, warehouseId: string): Promise<{ error: { code?: string; message: string } | null }> {
  const { data: found } = await db.from("warehouse_bins").select("id").eq("tenant_id", tenantId).eq("warehouse_id", warehouseId).eq("code", "RECV").maybeSingle();
  let binId = (found as { id: string } | null)?.id;
  if (!binId) {
    const { data, error } = await db.from("warehouse_bins").insert({ tenant_id: tenantId, warehouse_id: warehouseId, code: "RECV", kind: "receiving" }).select("id").single();
    if (error) return { error };
    binId = (data as { id: string }).id;
  }
  const { error } = await db.from("warehouses").update({ receiving_bin_id: binId }).eq("id", warehouseId).eq("tenant_id", tenantId);
  return { error };
}
