import { NextResponse, type NextRequest } from "next/server";
import { logChange } from "@/lib/changeLog";
import { getAuthUser } from "@/lib/supabase-server";
import { bad, dbFailure, guard, isUuid, ownsRow } from "@/lib/logistics/server";
import { loadReceipt } from "@/lib/logistics/receiptServer";

type Move = { line_id?: unknown; bin_id?: unknown; qty?: unknown; action?: unknown };

// POST post | reverse | cancel | putaway | quality. Everything that moves stock is one lg_* call, one transaction.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string; action: string }> }) {
  const ctx = await guard("goods_receipts");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, userId, controller, settings } = ctx;
  const { id, action } = await params;
  const row = await loadReceipt(ctx, id);
  if (!row) return bad("Not found", 404);
  if (settings.stock_owner === "erp" && action !== "cancel") return bad("Stock is kept in the ERP", 409);
  const body = await req.json().catch(() => ({}));
  let change = action;

  if (action === "post") {
    // Over-receipt beyond the allowance: a controller may say yes.
    const { error } = await admin.rpc("lg_post_receipt", { p_tenant: tenantId, p_receipt_id: row.id, p_user: userId, p_override: controller && body.override === true });
    if (error) return dbFailure(error);
    change = "posted";
  } else if (action === "reverse") {
    if (!controller) return bad("Only a stock controller can reverse a posting", 403);
    const note = String(body?.note ?? "").trim().slice(0, 500);
    if (!note) return bad("Say why it is reversed");
    const { error } = await admin.rpc("lg_reverse_receipt", { p_tenant: tenantId, p_receipt_id: row.id, p_user: userId, p_note: note });
    if (error) return dbFailure(error);
    change = "reversed";
  } else if (action === "cancel") {
    if (row.status !== "draft" && row.status !== "expected") return bad("Only an open receipt can be cancelled", 409);
    const { error } = await admin.from("goods_receipts").update({ status: "cancelled", updated_at: new Date().toISOString() }).eq("id", row.id).eq("tenant_id", tenantId).in("status", ["draft", "expected"]);
    if (error) return dbFailure(error);
    change = "cancelled";
  } else if (action === "putaway" || action === "quality") {
    const list = Array.isArray(body.lines) ? (body.lines as Move[]).filter((m) => isUuid(m.line_id) && Number(m.qty) > 0).slice(0, 200) : [];
    if (list.length === 0) return bad("Enter a quantity");
    if (action === "putaway") {
      for (const m of list) if (!(await ownsRow(admin, tenantId, "warehouse_bins", m.bin_id))) return bad("Choose a bin", 422);
      const { error } = await admin.rpc("lg_putaway", { p_tenant: tenantId, p_receipt_id: row.id, p_user: userId, p_moves: list.map((m) => ({ line_id: m.line_id, bin_id: m.bin_id, qty: Number(m.qty) })) });
      if (error) return dbFailure(error);
      change = "put away";
    } else {
      if (!list.every((m) => m.action === "accept" || m.action === "block")) return bad("Accept or block");
      const { error } = await admin.rpc("lg_quality", { p_tenant: tenantId, p_receipt_id: row.id, p_user: userId, p_decisions: list.map((m) => ({ line_id: m.line_id, action: m.action, qty: Number(m.qty) })) });
      if (error) return dbFailure(error);
      change = "quality decided";
    }
  } else return bad("Not found", 404);

  const user = await getAuthUser();
  await logChange(admin, { tenantId, objectType: "goods_receipts", objectId: row.id, objectLabel: row.ref, action: "update", actorId: userId, actorEmail: user?.email, changes: [{ field: "status", from: row.status, to: change }] });
  return NextResponse.json({ ok: true });
}
