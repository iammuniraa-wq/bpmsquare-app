import { NextResponse, type NextRequest } from "next/server";
import { readAllPages } from "@/lib/pagedRead";
import { isSchemaPending } from "@/lib/marketing/pending";
import { dbFailure, emptyPending, guard, isUuid, paging } from "@/lib/logistics/server";
import { loadOnHand } from "@/lib/logistics/stockServer";

// The On hand list. ?warehouse_id= &q= &category= &low=true &page=   and ?product_id= for one item's bins and last movements.
export async function GET(req: NextRequest) {
  const ctx = await guard("stock");
  if (ctx instanceof NextResponse) return ctx;
  const { supabase, tenantId, controller } = ctx;
  const url = new URL(req.url);

  const productId = url.searchParams.get("product_id");
  if (isUuid(productId)) {
    const [levels, value, balances, moves] = await Promise.all([
      supabase.from("stock_availability").select("warehouse_id, on_hand, reserved, in_picking, available").eq("tenant_id", tenantId).eq("product_id", productId),
      controller ? supabase.from("stock_valuation").select("avg_cost").eq("tenant_id", tenantId).eq("product_id", productId).maybeSingle() : Promise.resolve({ data: null }),
      readAllPages((a, b) => supabase.from("stock_balances").select("id, warehouse_id, bin_id, batch_id, stock_status, qty, warehouses(code), warehouse_bins(code), stock_batches(batch_no, expiry_date)").eq("tenant_id", tenantId).eq("product_id", productId).neq("qty", 0).order("id").range(a, b)),
      supabase.from("stock_movements").select("id, document_id, movement_type, is_reversal, direction, qty, created_at, stock_documents(ref, posting_date), warehouses(code)").eq("tenant_id", tenantId).eq("product_id", productId).order("created_at", { ascending: false }).limit(10),
    ]);
    const error = balances.error ?? moves.error;
    if (error) return isSchemaPending(error) ? emptyPending({ movements: [] }) : dbFailure(error);
    const { data: codes } = await supabase.from("warehouses").select("id, code").eq("tenant_id", tenantId);
    const code = new Map(((codes ?? []) as { id: string; code: string }[]).map((w) => [w.id, w.code]));
    return NextResponse.json({
      rows: balances.data ?? [], movements: moves.data ?? [],
      levels: ((levels.data ?? []) as { warehouse_id: string }[]).map((l) => ({ ...l, warehouse_code: code.get(l.warehouse_id) ?? "" })),
      avg_cost: (value.data as { avg_cost?: number } | null)?.avg_cost ?? null,
    });
  }

  const result = await loadOnHand(supabase, tenantId, {
    warehouseId: url.searchParams.get("warehouse_id"),
    q: url.searchParams.get("q"),
    category: url.searchParams.get("category"),
    low: url.searchParams.get("low") === "true",
  });
  if (result.error) return isSchemaPending(result.error) ? emptyPending() : dbFailure(result.error);
  const { page, size, from, to } = paging(url);
  // Cost is internal: admins and stock controllers only.
  const rows = result.rows.slice(from, to + 1).map((r) => (controller ? r : { ...r, value: null, avg_cost: null }));
  return NextResponse.json({ rows, total: result.rows.length, page, page_size: size, low_count: result.lowCount, show_value: controller });
}
