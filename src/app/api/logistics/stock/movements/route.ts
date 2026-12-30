import { NextResponse, type NextRequest } from "next/server";
import { isSchemaPending } from "@/lib/marketing/pending";
import { dbFailure, emptyPending, guard, isUuid, paging } from "@/lib/logistics/server";
import { MOVEMENT_TYPES } from "@/lib/logistics/movementTypes";
import { loadActorNames } from "@/lib/actorNames";

export async function GET(req: NextRequest) {
  const ctx = await guard("stock_movements");
  if (ctx instanceof NextResponse) return ctx;
  const url = new URL(req.url);
  const { page, size, from, to } = paging(url);
  let q = ctx.supabase.from("stock_movements")
    .select("id, document_id, movement_type, is_reversal, direction, qty, created_at, products(name, sku, uom), warehouses(code), warehouse_bins(code), stock_documents!stock_movements_tenant_id_document_id_fkey(ref, posting_date, posted_by)", { count: "exact" })
    .eq("tenant_id", ctx.tenantId);
  const warehouse = url.searchParams.get("warehouse_id");
  if (isUuid(warehouse)) q = q.eq("warehouse_id", warehouse);
  const product = url.searchParams.get("product_id");
  if (isUuid(product)) q = q.eq("product_id", product);
  const type = url.searchParams.get("type");
  if (type && type in MOVEMENT_TYPES) q = q.eq("movement_type", type);
  const { data, error, count } = await q.order("created_at", { ascending: false }).order("id").range(from, to);
  if (error) return isSchemaPending(error) ? emptyPending() : dbFailure(error);
  type Row = Record<string, unknown> & { stock_documents: { posted_by: string | null } | null };
  const rows = (data ?? []) as unknown as Row[];
  const names = await loadActorNames(ctx.admin, ctx.tenantId, rows.map((r) => r.stock_documents?.posted_by ?? null));
  return NextResponse.json({ rows: rows.map((r) => ({ ...r, by: names.get(r.stock_documents?.posted_by ?? "") ?? null })), total: count ?? rows.length, page, page_size: size });
}
