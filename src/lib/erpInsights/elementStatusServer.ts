import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { tenantHasFeature } from "@/lib/tenant";
import { canViewWorkcenter, resolvePermissions } from "@/lib/permissions";
import { itemNumberOf } from "@/lib/connectors/d365/itemPush/bodies";
import { readItemPushSettings } from "@/lib/connectors/d365/itemPush/server";
import { classifyElements, emptyCounts, ordersByItem, type ElementStatusAnswer } from "./elementStatus";

// The production status of a revision's elements: each element's pushed item number (the SAME function the item push uses, so the ZZ- test
// prefix of a sandbox is honoured) is looked up among the production orders the D365 read-back stored (erp_production_orders, migration 0270,
// no member policy: read here with the service role and the tenant filter). Anything missing (the module off, no permission, the ERP not
// connected, the migration pending) answers "unavailable" and the elements simply stay uncoloured. Nothing is written and the ERP is not called.

const CHUNK = 150;
const MAX_CODES = 6000;
const none = (): ElementStatusAnswer => ({ available: false, asOf: null, byId: {}, counts: emptyCounts() });

export async function elementProductionStatus(args: {
  admin: SupabaseClient; supabase: SupabaseClient; tenantId: string; userId: string; role: "admin" | "member";
  elements: readonly { id: string; element_code: string | null }[];
}): Promise<ElementStatusAnswer> {
  const { admin, supabase, tenantId, elements } = args;
  try {
    if (elements.length === 0) return none();
    if (!(await tenantHasFeature(supabase, tenantId, "erp_insights")) || !(await tenantHasFeature(supabase, tenantId, "contract_projects"))) return none();
    const perms = await resolvePermissions(supabase, tenantId, args.userId, args.role);
    if (!canViewWorkcenter(perms, "contract_projects")) return none();

    const settings = await readItemPushSettings(admin, tenantId);
    const prefix = settings.ok ? settings.prefix : "";
    const keysOf = (code: string): string[] => [...new Set([itemNumberOf(code, prefix), code])];

    const codes = [...new Set(elements.map((e) => (e.element_code ?? "").trim()).filter(Boolean))].slice(0, MAX_CODES);
    const refs = [...new Set(codes.flatMap(keysOf).flatMap((k) => [k, k.toUpperCase()]))];
    const rows: { item_ref: string | null; status: string | null; as_of: string | null }[] = [];
    for (let i = 0; i < refs.length; i += CHUNK) {
      const { data, error } = await admin.from("erp_production_orders").select("item_ref, status, as_of").eq("tenant_id", tenantId).in("item_ref", refs.slice(i, i + CHUNK));
      if (error) return none();
      rows.push(...((data ?? []) as { item_ref: string | null; status: string | null; as_of: string | null }[]));
    }
    const { byId, counts } = classifyElements(elements, ordersByItem(rows), keysOf);
    const asOf = rows.reduce<string | null>((m, r) => (r.as_of && (!m || r.as_of > m) ? r.as_of : m), null);
    return { available: true, asOf, byId, counts };
  } catch {
    return none();
  }
}
