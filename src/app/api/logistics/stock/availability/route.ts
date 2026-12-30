import { NextResponse, type NextRequest } from "next/server";
import { isSchemaPending } from "@/lib/marketing/pending";
import { bad, dbFailure, emptyPending, guard, isUuid } from "@/lib/logistics/server";

/** ?product_ids=a,b &warehouse_id= — what can still be promised. With the ERP as stock owner nothing is held here. */
export async function GET(req: NextRequest) {
  const ctx = await guard("stock");
  if (ctx instanceof NextResponse) return ctx;
  const url = new URL(req.url);
  const ids = (url.searchParams.get("product_ids") ?? "").split(",").filter(isUuid).slice(0, 200);
  if (ids.length === 0) return bad("product_ids is required");
  if (ctx.settings.stock_owner === "erp") return bad("Stock is kept in the ERP and it is not connected yet", 409);
  let q = ctx.supabase.from("stock_availability").select("*").eq("tenant_id", ctx.tenantId).in("product_id", ids);
  const warehouse = url.searchParams.get("warehouse_id");
  if (isUuid(warehouse)) q = q.eq("warehouse_id", warehouse);
  const { data, error } = await q;
  if (error) return isSchemaPending(error) ? emptyPending() : dbFailure(error);
  return NextResponse.json({ rows: data ?? [] });
}
