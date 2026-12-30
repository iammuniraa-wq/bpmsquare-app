import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { computeMasterAvailability } from "./availability";
import { loadLines } from "./server";
import { tenantHasFeature } from "@/lib/tenant";
import { expectedDateOf } from "./totals";
import type { SalesOrderLine } from "./types";

export const todayIso = (now: Date = new Date()): string => now.toISOString().slice(0, 10);

/** Free stock per product across warehouses, or null when the workspace does not run Logistics. */
async function ledgerStockOf(db: SupabaseClient, tenantId: string, ids: (string | null)[]): Promise<Map<string, number> | null> {
  const wanted = [...new Set(ids.filter((x): x is string => !!x))];
  if (wanted.length === 0) return null;
  try {
    if (!(await tenantHasFeature(db, tenantId, "logistics"))) return null;
    const { data, error } = await db.from("stock_availability").select("product_id, available").eq("tenant_id", tenantId).in("product_id", wanted);
    if (error) return null;
    const out = new Map<string, number>();
    for (const r of (data ?? []) as { product_id: string; available: number }[]) out.set(r.product_id, (out.get(r.product_id) ?? 0) + Number(r.available));
    return out;
  } catch {
    return null;
  }
}

/**
 * Re-asks master data (stock on hand, product lead time) for every line the ERP has not answered, stores the
 * result on the lines (availability_source 'master', availability_at now) and re-derives the order's expected
 * delivery date from ALL lines, so an ERP-confirmed date still counts. ERP rows (source 'erp') are never touched.
 */
export async function refreshOrderAvailability(
  db: SupabaseClient,
  tenantId: string,
  orderId: string,
  now: Date = new Date(),
): Promise<{ lines: SalesOrderLine[]; expected_date: string | null; refreshed_at: string }> {
  const lines = await loadLines(db, tenantId, orderId);
  const stamp = now.toISOString();
  const computed = await computeMasterAvailability(db, tenantId, lines, todayIso(now), await ledgerStockOf(db, tenantId, lines.map((l) => l.product_id)));

  for (const l of lines) {
    const r = computed[l.id];
    if (!r) continue;
    const { error } = await db.from("sales_order_lines").update({
      confirmed_qty: r.confirmed_qty, confirmed_date: r.confirmed_date, availability_source: "master", availability_at: stamp,
    }).eq("id", l.id).eq("order_id", orderId).eq("tenant_id", tenantId);
    if (error) throw new Error(error.message);
    l.confirmed_qty = r.confirmed_qty;
    l.confirmed_date = r.confirmed_date;
    l.availability_source = "master";
    l.availability_at = stamp;
  }

  const expected = expectedDateOf(lines);
  const { error } = await db.from("sales_orders").update({ expected_date: expected, updated_at: stamp }).eq("id", orderId).eq("tenant_id", tenantId);
  if (error) throw new Error(error.message);
  return { lines, expected_date: expected, refreshed_at: stamp };
}
