import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { readAllPages, type PgError } from "@/lib/pagedRead";
import { isUuid } from "./server";

export type OnHandRow = {
  key: string; product_id: string; warehouse_id: string; product_ref: string | null; product_name: string; sku: string | null;
  category: string | null; uom: string | null; warehouse_code: string;
  on_hand: number; reserved: number; in_picking: number; available: number; in_quality: number; in_transit: number;
  avg_cost: number; value: number; reorder_level: number | null; low: boolean;
};

type Avail = { product_id: string; warehouse_id: string; on_hand: number; in_quality: number; in_transit: number; reserved: number; in_picking: number; available: number };
type Prod = { id: string; ref: string | null; name: string; sku: string | null; category: string | null; uom: string | null; reorder_level: number | null };

/** One row per item and warehouse. Low stock is judged on the item's total across warehouses, like its reorder level. */
export async function loadOnHand(
  db: SupabaseClient, tenantId: string,
  filter: { warehouseId?: string | null; q?: string | null; category?: string | null; low?: boolean },
): Promise<{ rows: OnHandRow[]; lowCount: number; error: PgError }> {
  const [avail, products, warehouses, values] = await Promise.all([
    readAllPages<Avail>((a, b) => db.from("stock_availability").select("*").eq("tenant_id", tenantId).order("product_id").order("warehouse_id").range(a, b)),
    readAllPages<Prod>((a, b) => db.from("products").select("id, ref, name, sku, category, uom, reorder_level").eq("tenant_id", tenantId).eq("stock_managed", true).order("name").order("id").range(a, b)),
    db.from("warehouses").select("id, code").eq("tenant_id", tenantId),
    readAllPages<{ product_id: string; avg_cost: number }>((a, b) => db.from("stock_valuation").select("product_id, avg_cost").eq("tenant_id", tenantId).order("product_id").range(a, b)),
  ]);
  const error = avail.error ?? products.error ?? (warehouses.error as PgError) ?? values.error;
  if (error) return { rows: [], lowCount: 0, error };
  const prod = new Map((products.data ?? []).map((p) => [p.id, p]));
  const wh = new Map(((warehouses.data ?? []) as { id: string; code: string }[]).map((w) => [w.id, w.code]));
  const cost = new Map((values.data ?? []).map((v) => [v.product_id, Number(v.avg_cost)]));

  const totals = new Map<string, number>();
  for (const r of avail.data ?? []) totals.set(r.product_id, (totals.get(r.product_id) ?? 0) + Number(r.on_hand));
  const isLow = (p: Prod) => p.reorder_level != null && (totals.get(p.id) ?? 0) <= Number(p.reorder_level);
  const lowCount = [...prod.values()].filter(isLow).length;

  const q = (filter.q ?? "").trim().toLowerCase();
  const rows: OnHandRow[] = [];
  for (const r of avail.data ?? []) {
    const p = prod.get(r.product_id);
    if (!p) continue;
    if (isUuid(filter.warehouseId) && r.warehouse_id !== filter.warehouseId) continue;
    if (filter.category && p.category !== filter.category) continue;
    if (q && !`${p.name} ${p.sku ?? ""} ${p.ref ?? ""}`.toLowerCase().includes(q)) continue;
    if (filter.low && !isLow(p)) continue;
    const onHand = Number(r.on_hand);
    const avg = cost.get(p.id) ?? 0;
    rows.push({
      key: `${p.id}:${r.warehouse_id}`, product_id: p.id, warehouse_id: r.warehouse_id, product_ref: p.ref, product_name: p.name, sku: p.sku,
      category: p.category, uom: p.uom, warehouse_code: wh.get(r.warehouse_id) ?? "",
      on_hand: onHand, reserved: Number(r.reserved), in_picking: Number(r.in_picking), available: Number(r.available),
      in_quality: Number(r.in_quality), in_transit: Number(r.in_transit),
      avg_cost: avg, value: Math.round((onHand + Number(r.in_quality) + Number(r.in_transit)) * avg * 100) / 100,
      reorder_level: p.reorder_level == null ? null : Number(p.reorder_level), low: isLow(p),
    });
  }
  rows.sort((a, b) => a.product_name.localeCompare(b.product_name) || a.warehouse_code.localeCompare(b.warehouse_code));
  return { rows, lowCount, error: null };
}
