import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { itemNumberOf } from "@/lib/connectors/d365/itemPush/bodies";
import { readItemPushSettings } from "@/lib/connectors/d365/itemPush/server";
import { chunk } from "./pure";

/** For the scheduled read (D365 item number -> contract project): which project each item made from a drawing belongs to, so its orders are read and kept with the project. */
export async function projectItemNumbers(admin: SupabaseClient, tenantId: string, projectIds: readonly string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!projectIds.length) return out;
  const settings = await readItemPushSettings(admin, tenantId);
  const prefix = settings.ok ? settings.prefix : "";
  for (const part of chunk([...projectIds], 100)) {
    const { data } = await admin.from("element_items").select("sku, project_id").eq("tenant_id", tenantId).in("project_id", part).order("id").limit(1000);
    for (const r of (data ?? []) as { sku: string; project_id: string }[]) out.set(itemNumberOf(r.sku, prefix), r.project_id);
  }
  return out;
}
