import { NextResponse, type NextRequest } from "next/server";
import { diffForLog, logChange } from "@/lib/changeLog";
import { getAuthUser } from "@/lib/supabase-server";
import { isSchemaPending } from "@/lib/marketing/pending";
import { bad, dbFailure, emptyPending, guard, isUuid, nextDocRef, ownsRow, paging } from "@/lib/logistics/server";

export async function GET(req: NextRequest) {
  const ctx = await guard("stock_counts");
  if (ctx instanceof NextResponse) return ctx;
  const url = new URL(req.url);
  const { page, size, from, to } = paging(url);
  let q = ctx.supabase.from("stock_counts").select("id, ref, status, freeze:freeze_stock, blind, created_at, posted_at, warehouses(code)", { count: "exact" }).eq("tenant_id", ctx.tenantId);
  const status = url.searchParams.get("status");
  if (status) q = q.eq("status", status);
  const warehouseId = url.searchParams.get("warehouse_id");
  if (isUuid(warehouseId)) q = q.eq("warehouse_id", warehouseId);
  const { data, error, count } = await q.order("created_at", { ascending: false }).order("id").range(from, to);
  if (error) return isSchemaPending(error) ? emptyPending() : dbFailure(error);
  return NextResponse.json({ rows: data ?? [], total: count ?? 0, page, page_size: size });
}

export async function POST(req: NextRequest) {
  const ctx = await guard("stock_counts");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, userId, settings } = ctx;
  if (settings.stock_owner === "erp") return bad("Stock is kept in the ERP", 409);
  const body = await req.json().catch(() => ({}));
  if (!(await ownsRow(admin, tenantId, "warehouses", body?.warehouse_id))) return bad("Choose a warehouse", 422);

  const scope: Record<string, unknown> = {};
  for (const [key, table] of [["bin_ids", "warehouse_bins"], ["product_ids", "products"]] as const) {
    const ids = Array.isArray(body.scope?.[key]) ? (body.scope[key] as unknown[]).filter(isUuid).slice(0, 500) : [];
    if (ids.length === 0) continue;
    const { data } = await admin.from(table).select("id").eq("tenant_id", tenantId).in("id", ids);
    if ((data ?? []).length !== new Set(ids).size) return bad("Something in the selection was not found", 422);
    scope[key] = ids;
  }
  for (const key of ["zone", "category"]) {
    const v = String(body.scope?.[key] ?? "").trim().slice(0, 80);
    if (v) scope[key] = v;
  }

  const header = { warehouse_id: body.warehouse_id, scope, freeze_stock: body.freeze === true, blind: body.blind !== false, note: String(body.note ?? "").trim().slice(0, 500) || null };
  const ref = await nextDocRef(admin, tenantId, "stock_counts", "SC");
  const { data, error } = await admin.from("stock_counts").insert({ ...header, ref, tenant_id: tenantId, created_by: userId }).select("*").single();
  if (error) return dbFailure(error, "That number was just taken, save again");
  const id = (data as { id: string }).id;
  const user = await getAuthUser();
  await logChange(admin, { tenantId, objectType: "stock_counts", objectId: id, objectLabel: ref, action: "create", actorId: userId, actorEmail: user?.email, changes: diffForLog("stock_counts", {}, header) });
  return NextResponse.json(data, { status: 201 });
}
