import { NextResponse, type NextRequest } from "next/server";
import { logChange } from "@/lib/changeLog";
import { getAuthUser } from "@/lib/supabase-server";
import { bad, dbFailure, guard, isUuid, type LgCtx } from "@/lib/logistics/server";
import { deliveryWarehouse, linesFromOrder } from "@/lib/logistics/deliveryServer";

type Ctx = { params: Promise<{ id: string }> };

// POST reserves what is open on a confirmed order, as far as free stock goes. DELETE gives it back.
export async function POST(_req: NextRequest, { params }: Ctx) {
  const ctx = await guard("deliveries");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, userId, settings } = ctx;
  if (settings.stock_owner === "erp") return bad("Stock is kept in the ERP", 409);
  const from = await linesFromOrder(ctx, (await params).id);
  if ("res" in from) return from.res;
  const warehouse = await deliveryWarehouse(ctx, from.order.warehouse_id);
  if (!warehouse) return bad("Add a warehouse first", 409);
  let short = 0;
  for (const l of from.lines) {
    const { data, error } = await admin.rpc("lg_reserve", {
      p_tenant: tenantId, p_source_type: "sales_order_line", p_source_id: l.sales_order_line_id, p_product: l.product_id, p_warehouse: warehouse, p_qty: l.qty_base, p_user: userId,
    });
    if (error) return dbFailure(error);
    if (Number(data) < l.qty_base) short += 1;
  }
  await logReservation(ctx, from.order, "reserved");
  return NextResponse.json({ ok: true, short_lines: short });
}

export async function DELETE(_req: NextRequest, { params }: Ctx) {
  const ctx = await guard("deliveries");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId } = ctx;
  const { id } = await params;
  if (!isUuid(id)) return bad("Not found", 404);
  const { data: order } = await admin.from("sales_orders").select("id, ref").eq("id", id).eq("tenant_id", tenantId).maybeSingle();
  if (!order) return bad("Not found", 404);
  const { data: lines } = await admin.from("sales_order_lines").select("id").eq("order_id", id).eq("tenant_id", tenantId);
  for (const l of (lines ?? []) as { id: string }[]) {
    const { error } = await admin.rpc("lg_release", { p_tenant: tenantId, p_source_type: "sales_order_line", p_source_id: l.id });
    if (error) return dbFailure(error);
  }
  await logReservation(ctx, order as { id: string; ref: string }, "released");
  return NextResponse.json({ ok: true });
}

async function logReservation({ admin, tenantId, userId }: LgCtx, order: { id: string; ref: string }, what: string) {
  const user = await getAuthUser();
  await logChange(admin, { tenantId, objectType: "sales_orders", objectId: order.id, objectLabel: order.ref, action: "update", actorId: userId, actorEmail: user?.email, changes: [{ field: "Stock reservation", from: null, to: what }] });
}
