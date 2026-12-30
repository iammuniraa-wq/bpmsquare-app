import { NextResponse, type NextRequest } from "next/server";
import { logChange } from "@/lib/changeLog";
import { getAuthUser } from "@/lib/supabase-server";
import { bad, guard, isUuid, ownsRow } from "@/lib/logistics/server";
import { insertReceipt, linesFromPo } from "@/lib/logistics/receiptServer";

// A draft receipt with everything still open on the order. An existing open draft of the order is returned instead, so
// pressing Receive twice does not make two.
export async function POST(req: NextRequest, { params }: { params: Promise<{ poId: string }> }) {
  const ctx = await guard("goods_receipts");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, userId, settings } = ctx;
  if (settings.stock_owner === "erp") return bad("Stock is kept in the ERP", 409);
  const { poId } = await params;
  if (!isUuid(poId)) return bad("Purchase order not found", 404);
  const body = await req.json().catch(() => ({}));
  const open = await admin.from("goods_receipts").select("*").eq("tenant_id", tenantId).eq("purchase_order_id", poId).in("status", ["draft", "expected"]).limit(1);
  if (open.data?.length) return NextResponse.json(open.data[0]);
  const built = await linesFromPo(ctx, poId);
  if ("res" in built) return built.res;

  let warehouseId: unknown = body.warehouse_id || settings.default_warehouse_id;
  if (!warehouseId) {
    const { data } = await admin.from("warehouses").select("id").eq("tenant_id", tenantId).eq("status", "active").order("is_default", { ascending: false }).order("code").limit(1);
    warehouseId = (data?.[0] as { id: string } | undefined)?.id;
  }
  if (!(await ownsRow(admin, tenantId, "warehouses", warehouseId))) return bad("Add a warehouse in Settings > Logistics first", 409);

  const result = await insertReceipt(ctx, {
    kind: "purchase", warehouse_id: warehouseId as string, purchase_order_id: built.po.id, supplier_id: built.po.supplier_id,
    source_type: "purchase_order", source_id: built.po.id, received_date: new Date().toISOString().slice(0, 10),
  }, built.lines);
  if ("res" in result) return result.res;
  const user = await getAuthUser();
  await logChange(admin, { tenantId, objectType: "goods_receipts", objectId: result.row.id, objectLabel: result.row.ref, action: "create", actorId: userId, actorEmail: user?.email, changes: [{ field: "purchase order", from: null, to: built.po.ref }] });
  return NextResponse.json(result.row, { status: 201 });
}
