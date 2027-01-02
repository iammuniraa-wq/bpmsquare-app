import { NextResponse, type NextRequest } from "next/server";
import { bad, dbFailure, guard, isUuid, needsUpdate } from "@/lib/logistics/server";
import { isSchemaPending } from "@/lib/marketing/pending";
import { fulfilmentOf } from "@/lib/logistics/deliveryServer";
import { openQty, suggestDeliveryWarehouse, type WarehouseStock } from "@/lib/logistics/delivery";

// GET: what a sales order has reserved, in delivery, shipped and invoiced per line, its deliveries, and the warehouses a new
// delivery can go out of with the one proposed.
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await guard("deliveries");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, settings } = ctx;
  const { id } = await params;
  if (!isUuid(id)) return bad("Not found", 404);
  // "*": warehouse_id is not on every database yet.
  const { data: order } = await admin.from("sales_orders").select("*").eq("id", id).eq("tenant_id", tenantId).maybeSingle();
  if (!order) return bad("Not found", 404);
  const { data: rows, error } = await admin.from("sales_order_lines").select("id, line_no, description, product_id, qty, uom, products(stock_managed, uom)").eq("order_id", id).eq("tenant_id", tenantId).order("line_no");
  if (error) return dbFailure(error);
  type Row = { id: string; description: string; product_id: string | null; qty: number; uom: string | null; products: { stock_managed: boolean; uom: string | null } | { stock_managed: boolean; uom: string | null }[] | null };
  const lines = ((rows ?? []) as unknown as Row[]).map((l) => ({ ...l, product: Array.isArray(l.products) ? l.products[0] : l.products })).filter((l) => l.product?.stock_managed);
  const ids = lines.map((l) => l.product_id as string);
  const [deliveries, stock, reserved, done, warehouses] = await Promise.all([
    admin.from("deliveries").select("id, ref, status, planned_date").eq("tenant_id", tenantId).eq("sales_order_id", id).order("created_at"),
    ids.length ? admin.from("stock_availability").select("product_id, warehouse_id, available").eq("tenant_id", tenantId).in("product_id", ids) : Promise.resolve({ data: [] }),
    lines.length ? admin.from("stock_reservations").select("source_id, qty").eq("tenant_id", tenantId).eq("source_type", "sales_order_line").eq("status", "active").in("source_id", lines.map((l) => l.id)) : Promise.resolve({ data: [] }),
    fulfilmentOf(ctx, id),
    admin.from("warehouses").select("id, code, name").eq("tenant_id", tenantId).eq("status", "active").order("code"),
  ]);
  if (deliveries.error) return isSchemaPending(deliveries.error) ? needsUpdate() : dbFailure(deliveries.error);
  const available = new Map<string, number>();
  for (const s of (stock.data ?? []) as { product_id: string; available: number }[]) available.set(s.product_id, (available.get(s.product_id) ?? 0) + Number(s.available));
  const held = new Map(((reserved.data ?? []) as { source_id: string; qty: number }[]).map((r) => [r.source_id, Number(r.qty)]));
  const active = ((warehouses.data ?? []) as { id: string; code: string; name: string }[]);
  const stillOpen = lines.filter((l) => openQty(Number(l.qty), Number(done.get(l.id)?.qty_in_delivery ?? 0), Number(done.get(l.id)?.qty_shipped ?? 0)) > 0);
  const proposed = suggestDeliveryWarehouse(
    stillOpen.map((l) => l.product_id as string), (stock.data ?? []) as WarehouseStock[], active.map((w) => w.id),
    [(order as { warehouse_id?: string | null }).warehouse_id, settings.default_warehouse_id],
  );
  return NextResponse.json({
    status: (order as { status: string }).status,
    stock_owner: settings.stock_owner,
    lines: lines.map((l) => ({
      id: l.id, description: l.description, qty: Number(l.qty), uom: l.uom, base_uom: l.product?.uom ?? null,
      available: available.get(l.product_id as string) ?? 0, reserved: held.get(l.id) ?? 0,
      in_delivery: Number(done.get(l.id)?.qty_in_delivery ?? 0), shipped: Number(done.get(l.id)?.qty_shipped ?? 0), invoiced: Number(done.get(l.id)?.qty_invoiced ?? 0),
    })),
    deliveries: deliveries.data ?? [],
    warehouses: active.map((w) => ({ id: w.id, label: `${w.code} · ${w.name}` })),
    warehouse_id: proposed,
  });
}
