import { NextResponse, type NextRequest } from "next/server";
import { logChange } from "@/lib/changeLog";
import { getAuthUser } from "@/lib/supabase-server";
import { isSchemaPending } from "@/lib/marketing/pending";
import { bad, dbFailure, emptyPending, guard, isUuid, ownsRow, paging } from "@/lib/logistics/server";
import { resolveLines } from "@/lib/logistics/lines";
import { insertReceipt, isDate } from "@/lib/logistics/receiptServer";

export async function GET(req: NextRequest) {
  const ctx = await guard("goods_receipts");
  if (ctx instanceof NextResponse) return ctx;
  const url = new URL(req.url);
  const { page, size, from, to } = paging(url);
  let q = ctx.supabase.from("goods_receipts")
    .select("id, ref, kind, status, putaway_status, quality_status, expected_date, received_date, created_at, suppliers(name), purchase_orders(ref), warehouses!goods_receipts_tenant_id_warehouse_id_fkey(code)", { count: "exact" })
    .eq("tenant_id", ctx.tenantId);
  const status = url.searchParams.get("status");
  if (status) q = q.eq("status", status);
  const po = url.searchParams.get("purchase_order_id");
  if (po) q = q.eq("purchase_order_id", po);
  if (url.searchParams.get("putaway") === "open") q = q.eq("putaway_status", "open");
  const warehouseId = url.searchParams.get("warehouse_id");
  if (isUuid(warehouseId)) q = q.eq("warehouse_id", warehouseId);
  const { data, error, count } = await q.order("created_at", { ascending: false }).order("id").range(from, to);
  if (error) return isSchemaPending(error) ? emptyPending() : dbFailure(error);
  return NextResponse.json({ rows: data ?? [], total: count ?? 0, page, page_size: size });
}

// A receipt without an order. Receipts of a purchase order start at receipts/from-po/[poId].
export async function POST(req: NextRequest) {
  const ctx = await guard("goods_receipts");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, userId, settings } = ctx;
  if (settings.stock_owner === "erp") return bad("Stock is kept in the ERP", 409);
  const body = await req.json().catch(() => ({}));
  if (!(await ownsRow(admin, tenantId, "warehouses", body.warehouse_id))) return bad("Choose a warehouse", 422);
  if (body.supplier_id && !(await ownsRow(admin, tenantId, "suppliers", body.supplier_id))) return bad("Supplier not found", 422);
  const lines = await resolveLines(admin, tenantId, body.lines, { warehouseId: body.warehouse_id, receiving: true });
  if (!lines.ok) return bad(lines.error, lines.status);

  const result = await insertReceipt(ctx, {
    kind: "other", status: body.status === "expected" ? "expected" : "draft", warehouse_id: body.warehouse_id, source_type: "direct",
    supplier_id: body.supplier_id || null, expected_date: isDate(body.expected_date) ? body.expected_date : null,
    supplier_delivery_note: String(body.supplier_delivery_note ?? "").trim().slice(0, 100) || null,
    note: String(body.note ?? "").trim().slice(0, 500) || null,
  }, lines.lines.map((l) => ({
    product_id: l.product_id, qty: l.qty, qty_expected: l.qty, uom: l.uom, qty_base: l.qty_base, unit_cost: l.unit_cost,
    batch_id: l.batch_id, batch_no: l.batch_no, expiry_date: l.expiry_date, reason_id: l.reason_id,
  })));
  if ("res" in result) return result.res;
  const user = await getAuthUser();
  await logChange(admin, { tenantId, objectType: "goods_receipts", objectId: result.row.id, objectLabel: result.row.ref, action: "create", actorId: userId, actorEmail: user?.email });
  return NextResponse.json(result.row, { status: 201 });
}
