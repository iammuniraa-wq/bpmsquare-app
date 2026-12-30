import { NextResponse, type NextRequest } from "next/server";
import { bad, dbFailure, guard, isUuid, ownsRow } from "@/lib/logistics/server";
import { loadCount } from "@/lib/logistics/countServer";

/** { counts: [{ line_id, counted_qty, reason_id? }] } saves what was counted; { found: { product_id, bin_id? , counted_qty } } adds an item. */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await guard("stock_counts");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, userId } = ctx;
  const row = await loadCount(ctx, (await params).id);
  if (!row) return bad("Not found", 404);
  if (row.status !== "counting") return bad("Quantities can only be typed while counting", 409);
  const body = await req.json().catch(() => ({}));
  const now = new Date().toISOString();
  const qtyOf = (v: unknown): number | null | false => {
    if (v === null || v === "") return null;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 && n < 1e11 ? Math.round(n * 10000) / 10000 : false;
  };

  if (body?.found) {
    const f = body.found;
    const { data: p } = isUuid(f.product_id) ? await admin.from("products").select("stock_managed, track_batch").eq("id", f.product_id).eq("tenant_id", tenantId).maybeSingle() : { data: null };
    const product = p as { stock_managed: boolean; track_batch: boolean } | null;
    if (!product?.stock_managed) return bad("Item not found or not kept in stock", 422);
    let binId: string | null = null;
    if (f.bin_id) {
      const { data: bin } = isUuid(f.bin_id) ? await admin.from("warehouse_bins").select("id").eq("id", f.bin_id).eq("tenant_id", tenantId).eq("warehouse_id", row.warehouse_id).maybeSingle() : { data: null };
      if (!bin) return bad("Bin not found in this warehouse", 422);
      binId = f.bin_id;
    }
    let batchId: string | null = null;
    if (product.track_batch) {
      if (!(await ownsRow(admin, tenantId, "stock_batches", f.batch_id))) return bad("This item needs a batch", 422);
      const { data: batch } = await admin.from("stock_batches").select("product_id").eq("id", f.batch_id).eq("tenant_id", tenantId).maybeSingle();
      if ((batch as { product_id?: string } | null)?.product_id !== f.product_id) return bad("Batch not found for this item", 422);
      batchId = f.batch_id;
    }
    const qty = qtyOf(f.counted_qty);
    if (qty === false) return bad("Quantity is not valid");
    const { error } = await admin.from("stock_count_lines").insert({ tenant_id: tenantId, count_id: row.id, product_id: f.product_id, bin_id: binId, batch_id: batchId, book_qty: 0, counted_qty: qty, counted_by: userId, counted_at: now });
    if (error) return dbFailure(error, "That item is already on the list");
    return NextResponse.json({ ok: true }, { status: 201 });
  }

  if (!Array.isArray(body?.counts) || body.counts.length > 1000) return bad("Nothing to save");
  for (const c of body.counts as { line_id?: unknown; counted_qty?: unknown; reason_id?: unknown }[]) {
    if (!isUuid(c.line_id)) return bad("Line not found", 422);
    const qty = qtyOf(c.counted_qty);
    if (qty === false) return bad("Quantity is not valid");
    const patch: Record<string, unknown> = { counted_qty: qty, counted_by: userId, counted_at: now, recount: false };
    if (c.reason_id !== undefined) {
      if (c.reason_id && !(await ownsRow(admin, tenantId, "logistics_reasons", c.reason_id))) return bad("Reason not found", 422);
      patch.reason_id = c.reason_id || null;
    }
    const { error } = await admin.from("stock_count_lines").update(patch).eq("id", c.line_id).eq("count_id", row.id).eq("tenant_id", tenantId);
    if (error) return dbFailure(error);
  }
  return NextResponse.json({ ok: true });
}
