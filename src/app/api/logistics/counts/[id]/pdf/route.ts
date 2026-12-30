import { NextResponse, type NextRequest } from "next/server";
import { bad, dbFailure, guard } from "@/lib/logistics/server";
import { loadCount } from "@/lib/logistics/countServer";
import { loadDocLines } from "@/lib/logistics/docLines";
import { sheetResponse } from "@/lib/logistics/pdfResponse";

export const runtime = "nodejs";
export const maxDuration = 60;

/** The paper count sheet. It never prints the quantity on record, blind or not. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await guard("stock_counts");
  if (ctx instanceof NextResponse) return ctx;
  const count = await loadCount(ctx, (await params).id);
  if (!count) return bad("Not found", 404);
  const { lines, error } = await loadDocLines(ctx.supabase, ctx.tenantId, "stock_count_lines", "count_id", count.id);
  if (error) return dbFailure(error);
  const { data: wh } = await ctx.supabase.from("warehouses").select("code, name").eq("id", count.warehouse_id).eq("tenant_id", ctx.tenantId).maybeSingle();
  const w = wh as { code: string; name: string } | null;
  type L = { bin_code: string | null; batch: string | null; product: { name: string; sku: string | null; uom: string | null } | null };
  const rows = (lines as unknown as L[])
    .map((l) => [l.bin_code ?? "", l.product?.sku ?? "", l.product?.name ?? "", l.batch ?? "", l.product?.uom ?? "", ""])
    .sort((a, b) => a[0].localeCompare(b[0]) || a[2].localeCompare(b[2]));
  return sheetResponse(ctx, {
    title: "Count sheet", ref: count.ref,
    facts: [["Warehouse", w ? `${w.code} · ${w.name}` : ""]],
    columns: ["Bin", "SKU", "Item", "Batch", "Unit", "Counted"], rows, signatures: ["Counted by", "Checked by"],
  });
}
