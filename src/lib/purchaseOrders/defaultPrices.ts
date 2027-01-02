import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

/** The first positive number of the list, else null. */
export function firstPrice(...values: unknown[]): number | null {
  for (const v of values) {
    const n = Number(v);
    if (v !== null && v !== undefined && Number.isFinite(n) && n > 0) return n;
  }
  return null;
}

/**
 * The rate each product was last ordered at in this workspace, from order lines priced above 0. A line at 0 is left out:
 * it is the Reorder default this replaces, not a price. Empty while the catalog link on order lines (0130) is missing.
 */
export async function lastOrderRates(db: SupabaseClient, tenantId: string, productIds?: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (productIds && productIds.length === 0) return out;
  let q = db.from("purchase_order_lines").select("product_id, rate, purchase_orders(created_at)")
    .eq("tenant_id", tenantId).not("product_id", "is", null).gt("rate", 0).limit(5000);
  // A long id list would overflow the request URL; past that, read the workspace's lines and pick in memory.
  if (productIds && productIds.length <= 100) q = q.in("product_id", productIds);
  const { data, error } = await q;
  if (error) return out;
  type Row = { product_id: string; rate: number; purchase_orders: { created_at: string } | { created_at: string }[] | null };
  const when = new Map<string, string>();
  for (const r of (data ?? []) as unknown as Row[]) {
    const po = Array.isArray(r.purchase_orders) ? r.purchase_orders[0] : r.purchase_orders;
    const at = po?.created_at ?? "";
    if (!out.has(r.product_id) || at > (when.get(r.product_id) ?? "")) {
      out.set(r.product_id, Number(r.rate));
      when.set(r.product_id, at);
    }
  }
  return out;
}
