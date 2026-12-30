import { NextResponse, type NextRequest } from "next/server";
import { bad, dbFailure, guard, isUuid } from "@/lib/logistics/server";
import { loadActorNames } from "@/lib/actorNames";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await guard("stock_movements");
  if (ctx instanceof NextResponse) return ctx;
  const { id } = await params;
  if (!isUuid(id)) return bad("Not found", 404);
  const [doc, lines] = await Promise.all([
    ctx.supabase.from("stock_documents").select("*").eq("id", id).eq("tenant_id", ctx.tenantId).maybeSingle(),
    ctx.supabase.from("stock_movements").select("id, line_no, movement_type, is_reversal, direction, qty, stock_status, products(name, sku, uom), warehouses(code), warehouse_bins(code), stock_batches(batch_no)").eq("tenant_id", ctx.tenantId).eq("document_id", id).order("line_no"),
  ]);
  if (doc.error || lines.error) return dbFailure((doc.error ?? lines.error)!);
  if (!doc.data) return bad("Not found", 404);
  const names = await loadActorNames(ctx.admin, ctx.tenantId, [(doc.data as { posted_by: string | null }).posted_by]);
  return NextResponse.json({ ...doc.data, by: [...names.values()][0] ?? null, lines: lines.data ?? [] });
}
