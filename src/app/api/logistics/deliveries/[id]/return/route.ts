import { NextResponse, type NextRequest } from "next/server";
import { logChange } from "@/lib/changeLog";
import { getAuthUser } from "@/lib/supabase-server";
import { bad, guard, isUuid } from "@/lib/logistics/server";
import { loadDelivery } from "@/lib/logistics/deliveryServer";
import { insertReceipt } from "@/lib/logistics/receiptServer";
import { leftToReturn, planReturn } from "@/lib/logistics/returns";
import { returnableDelivery } from "@/lib/logistics/returnServer";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Ctx) {
  const ctx = await guard("goods_receipts");
  if (ctx instanceof NextResponse) return ctx;
  const row = await loadDelivery(ctx, (await params).id);
  if (!row) return bad("Not found", 404);
  const lines = await returnableDelivery(ctx, row.id);
  return NextResponse.json({ rows: lines.map((l) => ({ line_id: l.line_id, left: leftToReturn(l), uom: l.uom })) });
}

// POST { lines: [{ line_id, qty }], note? }: a draft customer return. Posting it brings the stock back at its old cost.
export async function POST(req: NextRequest, { params }: Ctx) {
  const ctx = await guard("goods_receipts");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, userId, settings } = ctx;
  if (settings.stock_owner === "erp") return bad("Stock is kept in the ERP", 409);
  const row = await loadDelivery(ctx, (await params).id);
  if (!row) return bad("Not found", 404);
  if (row.kind === "supplier_return" || (row.status !== "shipped" && row.status !== "delivered")) return bad("Only a shipped delivery can be returned", 409);
  const body = await req.json().catch(() => ({}));
  const asked = Array.isArray(body.lines) ? (body.lines as { line_id?: unknown; qty?: unknown }[]).filter((l) => isUuid(l.line_id)).slice(0, 500).map((l) => ({ line_id: l.line_id as string, qty: Number(l.qty) })) : [];
  const open = await returnableDelivery(ctx, row.id);
  const plan = planReturn(open, asked);
  if (!plan.ok) return bad(plan.error, 409);
  const cost = new Map(open.map((l) => [l.line_id, l.unit_cost]));
  const made = await insertReceipt(ctx, {
    kind: "customer_return", warehouse_id: row.warehouse_id, account_id: row.account_id, delivery_id: row.id, source_type: "delivery", source_id: row.id,
    received_date: new Date().toISOString().slice(0, 10), note: String(body.note ?? "").trim().slice(0, 500) || null,
  }, plan.lines.map((l) => ({
    delivery_line_id: l.line_id, product_id: l.product_id, qty: l.qty, qty_expected: l.qty, uom: l.uom, qty_base: l.qty_base,
    unit_cost: cost.get(l.line_id) ?? null, to_quality: true,
  })));
  if ("res" in made) return made.res;
  const user = await getAuthUser();
  await logChange(admin, { tenantId, objectType: "goods_receipts", objectId: made.row.id, objectLabel: made.row.ref, action: "create", actorId: userId, actorEmail: user?.email, changes: [{ field: "Return of", from: null, to: row.ref }] });
  return NextResponse.json({ id: made.row.id }, { status: 201 });
}
