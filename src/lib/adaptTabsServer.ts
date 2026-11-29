import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cleanHiddenTabs, type AdaptTabsObject } from "./adaptTabs";

/** The tabs this workspace hid. Anything unreadable (no row, no table) hides nothing. */
export async function loadHiddenTabs(supabase: SupabaseClient, tenantId: string, object: AdaptTabsObject): Promise<string[]> {
  const { data, error } = await supabase.from("page_layouts").select("layout").eq("tenant_id", tenantId).eq("object_type", object).maybeSingle();
  return error ? [] : cleanHiddenTabs(object, data?.layout);
}
