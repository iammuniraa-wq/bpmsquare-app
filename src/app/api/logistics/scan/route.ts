import { NextResponse, type NextRequest } from "next/server";
import { bad, guard } from "@/lib/logistics/server";
import { resolveScan } from "@/lib/logistics/scanServer";

export async function GET(req: NextRequest) {
  const ctx = await guard("stock");
  if (ctx instanceof NextResponse) return ctx;
  const url = new URL(req.url);
  const hit = await resolveScan(ctx, url.searchParams.get("code") ?? "", url.searchParams.get("warehouse_id"));
  return hit ? NextResponse.json(hit) : bad("Nothing matches that code", 404);
}
