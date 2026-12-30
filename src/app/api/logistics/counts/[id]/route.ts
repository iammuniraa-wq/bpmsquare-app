import { NextResponse, type NextRequest } from "next/server";
import { bad, dbFailure, guard } from "@/lib/logistics/server";
import { hideBook, loadCount } from "@/lib/logistics/countServer";
import { loadDocLines } from "@/lib/logistics/docLines";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await guard("stock_counts");
  if (ctx instanceof NextResponse) return ctx;
  const row = await loadCount(ctx, (await params).id);
  if (!row) return bad("Not found", 404);
  const { lines, error } = await loadDocLines(ctx.supabase, ctx.tenantId, "stock_count_lines", "count_id", row.id);
  if (error) return dbFailure(error);
  let cost: Record<string, number> = {};
  if (ctx.controller) {
    const { data } = await ctx.supabase.from("stock_valuation").select("product_id, avg_cost").eq("tenant_id", ctx.tenantId);
    cost = Object.fromEntries(((data ?? []) as { product_id: string; avg_cost: number }[]).map((v) => [v.product_id, Number(v.avg_cost)]));
  }
  const shown = hideBook(lines as Record<string, unknown>[], row, ctx.controller);
  return NextResponse.json({ ...row, lines: shown.map((l) => ({ ...l, avg_cost: cost[l.product_id as string] ?? null })), controller: ctx.controller });
}
