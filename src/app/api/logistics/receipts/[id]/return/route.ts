import { NextResponse, type NextRequest } from "next/server";
import { logChange } from "@/lib/changeLog";
import { getAuthUser } from "@/lib/supabase-server";
import { bad, guard, isUuid } from "@/lib/logistics/server";
import { loadReceipt } from "@/lib/logistics/receiptServer";
import { insertDelivery } from "@/lib/logistics/deliveryServer";
import { leftToReturn, planReturn } from "@/lib/logistics/returns";
import { returnableReceipt } from "@/lib/logistics/returnServer";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Ctx) {
  const ctx = await guard("deliveries");
  if (ctx instanceof NextResponse) return ctx;
  const row = await loadReceipt(ctx, (await params).id);
  if (!row) return bad("Not found", 404);
  const lines = await returnableReceipt(ctx, row.id);
  return NextResponse.json({ rows: lines.map((l) => ({ line_id: l.line_id, left: leftToReturn(l), uom: l.uom })) });
}

// POST { lines: [{ line_id, qty }], note? }: a draft return to the supplier, shipped like any delivery.
export async function POST(req: NextRequest, { params }: Ctx) {
  const ctx = await guard("deliveries");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, userId, settings } = ctx;
  if (settings.stock_owner === "erp") return bad("Stock is kept in the ERP", 409);
  const row = await loadReceipt(ctx, (await params).id);
  if (!row) return bad("Not found", 404);
  if (row.status !== "posted" || row.kind === "customer_return") return bad("Only a posted receipt can be sent back", 409);
  const body = await req.json().catch(() => ({}));
  const asked = Array.isArray(body.lines) ? (body.lines as { line_id?: unknown; qty?: unknown }[]).filter((l) => isUuid(l.line_id)).slice(0, 500).map((l) => ({ line_id: l.line_id as string, qty: Number(l.qty) })) : [];
  const plan = planReturn(await returnableReceipt(ctx, row.id), asked);
  if (!plan.ok) return bad(plan.error, 409);
  const made = await insertDelivery(ctx, {
    kind: "supplier_return", warehouse_id: row.warehouse_id, supplier_id: (row.supplier_id as string | null) ?? null, goods_receipt_id: row.id,
    source_type: "goods_receipt", source_id: row.id, note: String(body.note ?? "").trim().slice(0, 500) || null,
  }, plan.lines.map((l) => ({ sales_order_line_id: null, goods_receipt_line_id: l.line_id, product_id: l.product_id, description: null, qty: l.qty, uom: l.uom ?? "Nos", qty_base: l.qty_base })));
  if ("res" in made) return made.res;
  const user = await getAuthUser();
  await logChange(admin, { tenantId, objectType: "deliveries", objectId: made.row.id, objectLabel: made.row.ref, action: "create", actorId: userId, actorEmail: user?.email, changes: [{ field: "Return of", from: null, to: row.ref }] });
  return NextResponse.json({ id: made.row.id }, { status: 201 });
}
