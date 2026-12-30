import { NextResponse } from "next/server";
import { bad, dbFailure, guard } from "@/lib/logistics/server";

// Purchase orders something can still be received against. Orders that live in Dynamics 365 are received there.
export async function GET() {
  const ctx = await guard("goods_receipts");
  if (ctx instanceof NextResponse) return ctx;
  const { data, error } = await ctx.supabase.from("purchase_orders").select("*, suppliers(name)").eq("tenant_id", ctx.tenantId)
    .in("status", ["draft", "sent", "partially_received"]).order("created_at", { ascending: false }).limit(200);
  if (error) return dbFailure(error);
  if (!data) return bad("Not found", 404);
  return NextResponse.json({ rows: (data as { source?: string | null }[]).filter((p) => p.source !== "d365") });
}
