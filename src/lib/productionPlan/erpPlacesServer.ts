import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { readAllPages } from "@/lib/pagedRead";
import { splitPlaces, type ErpPlaces } from "./erpPlaces";

/** The tables and bays D365 has, from the stored read-back. Empty while they were never read (or 0275 is pending): a person then types the code. */
export async function loadErpPlaces(admin: SupabaseClient, tenantId: string): Promise<ErpPlaces> {
  const { data, error } = await readAllPages<{ resource_ref: string; name: string | null; type: string | null }>((lo, hi) =>
    admin.from("erp_production_resources").select("resource_ref, name, type").eq("tenant_id", tenantId).order("id").range(lo, hi));
  return error ? { tables: [], bays: [] } : splitPlaces(data ?? []);
}
