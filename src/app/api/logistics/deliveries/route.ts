import { NextResponse, type NextRequest } from "next/server";
import { logChange } from "@/lib/changeLog";
import { getAuthUser } from "@/lib/supabase-server";
import { isSchemaPending } from "@/lib/marketing/pending";
import { bad, dbFailure, emptyPending, guard, isUuid, ownsRow, paging } from "@/lib/logistics/server";
import { resolveLines } from "@/lib/logistics/lines";
import { isDate } from "@/lib/logistics/receiptServer";
import { deliveryWarehouse, insertDelivery } from "@/lib/logistics/deliveryServer";
import { DELIVERY_LIST_SELECT, withReturnReceipt } from "@/lib/logistics/listServer";

const STATUSES = ["draft", "released", "picked", "packed", "shipped", "delivered", "cancelled"];

export async function GET(req: NextRequest) {
  const ctx = await guard("deliveries");
  if (ctx instanceof NextResponse) return ctx;
  const url = new URL(req.url);
  const { page, size, from, to } = paging(url);
  let q = ctx.supabase.from("deliveries")
    .select(DELIVERY_LIST_SELECT, { count: "exact" })
    .eq("tenant_id", ctx.tenantId);
  const status = url.searchParams.get("status") ?? "";
  if (STATUSES.includes(status)) q = q.eq("status", status);
  const order = url.searchParams.get("sales_order_id");
  if (isUuid(order)) q = q.eq("sales_order_id", order);
  const warehouseId = url.searchParams.get("warehouse_id");
  if (isUuid(warehouseId)) q = q.eq("warehouse_id", warehouseId);
  const { data, error, count } = await q.order("created_at", { ascending: false }).range(from, to);
  if (error) return isSchemaPending(error) ? emptyPending() : dbFailure(error);
  const rows = await withReturnReceipt(ctx.supabase, ctx.tenantId, data ?? []);
  return NextResponse.json({ rows, total: count ?? 0, page, page_size: size });
}

// POST a delivery without a sales order.
export async function POST(req: NextRequest) {
  const ctx = await guard("deliveries");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, userId, settings } = ctx;
  if (settings.stock_owner === "erp") return bad("Stock is kept in the ERP", 409);
  const body = await req.json().catch(() => null);
  if (!body) return bad("Nothing to save");
  if (!(await ownsRow(admin, tenantId, "accounts", body.account_id))) return bad("Choose a customer", 422);
  const warehouse = await deliveryWarehouse(ctx, body.warehouse_id);
  if (!warehouse) return bad("Add a warehouse first", 409);
  const resolved = await resolveLines(admin, tenantId, body.lines, { warehouseId: warehouse, receiving: false });
  if (!resolved.ok) return bad(resolved.error, resolved.status);
  const made = await insertDelivery(ctx, {
    kind: "no_order", warehouse_id: warehouse, account_id: body.account_id, source_type: "direct",
    planned_date: isDate(body.planned_date) ? body.planned_date : null, note: String(body.note ?? "").trim().slice(0, 500) || null,
  }, resolved.lines.map((l) => ({ sales_order_line_id: null, product_id: l.product_id, description: null, qty: l.qty, uom: l.uom, qty_base: l.qty_base })));
  if ("res" in made) return made.res;
  const user = await getAuthUser();
  await logChange(admin, { tenantId, objectType: "deliveries", objectId: made.row.id, objectLabel: made.row.ref, action: "create", actorId: userId, actorEmail: user?.email });
  return NextResponse.json({ id: made.row.id }, { status: 201 });
}
