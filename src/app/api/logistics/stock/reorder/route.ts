import { NextResponse } from "next/server";
import { isSchemaPending } from "@/lib/marketing/pending";
import { dbFailure, emptyPending, guard } from "@/lib/logistics/server";
import { loadOnHand } from "@/lib/logistics/stockServer";
import { firstPrice, lastOrderRates } from "@/lib/purchaseOrders/defaultPrices";

// Items at or below their reorder level, with the preferred supplier to order from and the price an order starts at.
export async function GET() {
  const ctx = await guard("stock");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId } = ctx;
  const stock = await loadOnHand(admin, tenantId, {});
  if (stock.error) return isSchemaPending(stock.error) ? emptyPending() : dbFailure(stock.error);
  // From products, not from the balances: an item that was never received is low too.
  const { data, error } = await admin.from("products").select("*").eq("tenant_id", tenantId).eq("stock_managed", true).not("reorder_level", "is", null).order("name").limit(2000);
  if (error) return dbFailure(error);
  const available = new Map<string, number>();
  for (const r of stock.rows) available.set(r.product_id, (available.get(r.product_id) ?? 0) + r.available);
  type P = { id: string; name: string; uom: string | null; reorder_level: number; supplier_id?: string | null; cost_price?: number | null };
  const low = ((data ?? []) as P[]).filter((p) => (available.get(p.id) ?? 0) <= Number(p.reorder_level));
  const supplierIds = [...new Set(low.map((p) => p.supplier_id).filter(Boolean) as string[])];
  const { data: suppliers } = supplierIds.length ? await admin.from("suppliers").select("id, name").eq("tenant_id", tenantId).in("id", supplierIds) : { data: [] };
  const names = new Map(((suppliers ?? []) as { id: string; name: string }[]).map((s) => [s.id, s.name]));
  const unpriced = low.filter((p) => firstPrice(p.cost_price) === null).map((p) => p.id);
  const last = await lastOrderRates(admin, tenantId, unpriced);
  return NextResponse.json({
    rows: low.map((p) => ({
      product_id: p.id, name: p.name, uom: p.uom ?? "Nos", available: available.get(p.id) ?? 0, reorder_level: Number(p.reorder_level),
      supplier_id: p.supplier_id ?? null, supplier: names.get(p.supplier_id ?? "") ?? null,
      price: firstPrice(p.cost_price, last.get(p.id)),
    })),
  });
}
