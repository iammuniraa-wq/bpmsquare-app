import { NextResponse, type NextRequest } from "next/server";
import { assertObjectFeature } from "@/lib/objectFeatures";
import { exportDocs } from "@/lib/logistics/dwDocs";
import { dwCaller } from "@/lib/logistics/dw";

export async function POST(request: NextRequest) {
  const ctx = await dwCaller();
  if (ctx instanceof NextResponse) return ctx;
  const { tenantId } = ctx;
  const gate = await assertObjectFeature(tenantId, "goods_receipts");
  if (gate) return gate;
  return exportDocs("goods_receipts", request, ctx);
}
