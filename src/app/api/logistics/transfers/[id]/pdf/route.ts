import { NextResponse, type NextRequest } from "next/server";
import { bad, dbFailure, guard, isUuid } from "@/lib/logistics/server";
import { loadDocLines } from "@/lib/logistics/docLines";
import { sheetResponse } from "@/lib/logistics/pdfResponse";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await guard("stock_transfers");
  if (ctx instanceof NextResponse) return ctx;
  const { id } = await params;
  if (!isUuid(id)) return bad("Not found", 404);
  const { data } = await ctx.supabase.from("stock_transfers").select("ref, from_warehouse_id, to_warehouse_id, created_at, note").eq("id", id).eq("tenant_id", ctx.tenantId).maybeSingle();
  const t = data as { ref: string; from_warehouse_id: string; to_warehouse_id: string; created_at: string; note: string | null } | null;
  if (!t) return bad("Not found", 404);
  const { lines, error } = await loadDocLines(ctx.supabase, ctx.tenantId, "stock_transfer_lines", "transfer_id", id);
  if (error) return dbFailure(error);
  const { data: whs } = await ctx.supabase.from("warehouses").select("id, code, name").eq("tenant_id", ctx.tenantId).in("id", [t.from_warehouse_id, t.to_warehouse_id]);
  const name = new Map(((whs ?? []) as { id: string; code: string; name: string }[]).map((w) => [w.id, `${w.code} · ${w.name}`]));
  type L = { qty: number; uom: string; bin_code: string | null; to_bin_code: string | null; batch: string | null; product: { name: string; sku: string | null } | null };
  return sheetResponse(ctx, {
    title: "Transfer note", ref: t.ref,
    facts: [["From", name.get(t.from_warehouse_id) ?? ""], ["To", name.get(t.to_warehouse_id) ?? ""], ["Date", t.created_at.slice(0, 10)], ...(t.note ? [["Note", t.note] as [string, string]] : [])],
    columns: ["SKU", "Item", "Batch", "From bin", "To bin", "Quantity"],
    rows: (lines as unknown as L[]).map((l) => [l.product?.sku ?? "", l.product?.name ?? "", l.batch ?? "", l.bin_code ?? "", l.to_bin_code ?? "", `${Number(l.qty)} ${l.uom}`]),
    signatures: ["Sent by", "Received by"],
  });
}
