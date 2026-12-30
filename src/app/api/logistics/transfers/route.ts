import { NextResponse, type NextRequest } from "next/server";
import { diffForLog, logChange } from "@/lib/changeLog";
import { getAuthUser } from "@/lib/supabase-server";
import { isSchemaPending } from "@/lib/marketing/pending";
import { bad, dbFailure, emptyPending, guard, nextDocRef, ownsRow, paging } from "@/lib/logistics/server";
import { resolveLines } from "@/lib/logistics/lines";

export async function GET(req: NextRequest) {
  const ctx = await guard("stock_transfers");
  if (ctx instanceof NextResponse) return ctx;
  const url = new URL(req.url);
  const { page, size, from, to } = paging(url);
  let q = ctx.supabase.from("stock_transfers")
    .select("id, ref, status, two_step, created_at, shipped_at, received_at, from:warehouses!stock_transfers_tenant_id_from_warehouse_id_fkey(code), to:warehouses!stock_transfers_tenant_id_to_warehouse_id_fkey(code)", { count: "exact" })
    .eq("tenant_id", ctx.tenantId);
  const status = url.searchParams.get("status");
  if (status) q = q.eq("status", status);
  const { data, error, count } = await q.order("created_at", { ascending: false }).order("id").range(from, to);
  if (error) return isSchemaPending(error) ? emptyPending() : dbFailure(error);
  return NextResponse.json({ rows: data ?? [], total: count ?? 0, page, page_size: size });
}

export async function POST(req: NextRequest) {
  const ctx = await guard("stock_transfers");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, userId, settings } = ctx;
  if (settings.stock_owner === "erp") return bad("Stock is kept in the ERP", 409);
  const body = await req.json().catch(() => ({}));
  const fromId = body?.from_warehouse_id;
  const toId = body?.to_warehouse_id;
  if (!(await ownsRow(admin, tenantId, "warehouses", fromId)) || !(await ownsRow(admin, tenantId, "warehouses", toId))) return bad("Choose both warehouses", 422);
  const twoStep = body.two_step === true;
  if (twoStep && fromId === toId) return bad("Two steps need two different warehouses");
  const lines = await resolveLines(admin, tenantId, body.lines, { warehouseId: fromId, toWarehouseId: toId, receiving: false });
  if (!lines.ok) return bad(lines.error, lines.status);

  const header = { from_warehouse_id: fromId, to_warehouse_id: toId, two_step: twoStep, note: String(body.note ?? "").trim().slice(0, 500) || null };
  const ref = await nextDocRef(admin, tenantId, "stock_transfers", "ST");
  const { data, error } = await admin.from("stock_transfers").insert({ ...header, ref, tenant_id: tenantId, created_by: userId }).select("*").single();
  if (error) return dbFailure(error, "That number was just taken, save again");
  const id = (data as { id: string }).id;
  const { error: lineError } = await admin.from("stock_transfer_lines").insert(lines.lines.map((l) => ({
    tenant_id: tenantId, transfer_id: id, line_no: l.line_no, product_id: l.product_id, qty: l.qty, uom: l.uom, qty_base: l.qty_base,
    from_bin_id: l.bin_id, to_bin_id: l.to_bin_id, batch_id: l.batch_id,
  })));
  if (lineError) {
    await admin.from("stock_transfers").delete().eq("id", id).eq("tenant_id", tenantId);
    return dbFailure(lineError);
  }
  const user = await getAuthUser();
  await logChange(admin, { tenantId, objectType: "stock_transfers", objectId: id, objectLabel: ref, action: "create", actorId: userId, actorEmail: user?.email, changes: diffForLog("stock_transfers", {}, header) });
  return NextResponse.json(data, { status: 201 });
}
