import { NextResponse, type NextRequest } from "next/server";
import { logChange } from "@/lib/changeLog";
import { getAuthUser } from "@/lib/supabase-server";
import { bad, guard, isUuid } from "@/lib/logistics/server";
import { deliveryWarehouse, insertDelivery, linesFromOrder } from "@/lib/logistics/deliveryServer";

// POST: the draft delivery of what is still open on a confirmed order, out of the chosen warehouse (warehouse_id, one of
// this workspace's active ones). An existing draft is opened instead of a second one.
export async function POST(req: NextRequest, { params }: { params: Promise<{ orderId: string }> }) {
  const ctx = await guard("deliveries");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, userId, settings } = ctx;
  if (settings.stock_owner === "erp") return bad("Stock is kept in the ERP", 409);
  const { orderId } = await params;
  if (isUuid(orderId)) {
    const { data: draft } = await admin.from("deliveries").select("id").eq("tenant_id", tenantId).eq("sales_order_id", orderId).eq("status", "draft").limit(1).maybeSingle();
    if (draft) return NextResponse.json({ id: (draft as { id: string }).id });
  }
  const from = await linesFromOrder(ctx, orderId);
  if ("res" in from) return from.res;
  const { order, lines } = from;
  const body = await req.json().catch(() => ({}));
  const chosen = typeof body?.warehouse_id === "string" && body.warehouse_id ? body.warehouse_id : null;
  // deliveryWarehouse only ever returns an active warehouse of this tenant, so a foreign or closed id never gets through.
  const warehouse = await deliveryWarehouse(ctx, chosen, order.warehouse_id);
  if (!warehouse) return bad("Add a warehouse first", 409);
  if (chosen && warehouse !== chosen) return bad("Choose one of your active warehouses", 422);
  const made = await insertDelivery(ctx, {
    kind: "standard", warehouse_id: warehouse, account_id: order.account_id, contact_id: order.contact_id ?? null,
    sales_order_id: order.id, source_type: "sales_order", source_id: order.id, ship_to: order.ship_to ?? null,
    planned_date: order.expected_date ?? order.requested_date ?? null,
  }, lines);
  if ("res" in made) return made.res;
  const user = await getAuthUser();
  await logChange(admin, { tenantId, objectType: "deliveries", objectId: made.row.id, objectLabel: made.row.ref, action: "create", actorId: userId, actorEmail: user?.email, changes: [{ field: "Sales order", from: null, to: order.ref }] });
  return NextResponse.json({ id: made.row.id }, { status: 201 });
}
