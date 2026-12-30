import { NextResponse, type NextRequest } from "next/server";
import { bad, dbFailure, guard, isUuid } from "@/lib/logistics/server";
import { loadDocLines } from "@/lib/logistics/docLines";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await guard("stock_transfers");
  if (ctx instanceof NextResponse) return ctx;
  const { id } = await params;
  if (!isUuid(id)) return bad("Not found", 404);
  const { data, error } = await ctx.supabase.from("stock_transfers").select("*").eq("id", id).eq("tenant_id", ctx.tenantId).maybeSingle();
  if (error) return dbFailure(error);
  if (!data) return bad("Not found", 404);
  const lines = await loadDocLines(ctx.supabase, ctx.tenantId, "stock_transfer_lines", "transfer_id", id);
  if (lines.error) return dbFailure(lines.error);
  return NextResponse.json({ ...data, lines: lines.lines });
}
