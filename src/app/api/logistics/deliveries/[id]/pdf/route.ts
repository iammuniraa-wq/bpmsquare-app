import { NextResponse, type NextRequest } from "next/server";
import { bad, guard } from "@/lib/logistics/server";
import { loadDelivery } from "@/lib/logistics/deliveryServer";
import { deliverySheet, type DeliveryDoc } from "@/lib/logistics/deliverySheet";
import { sheetResponse } from "@/lib/logistics/pdfResponse";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await guard("deliveries");
  if (ctx instanceof NextResponse) return ctx;
  const row = await loadDelivery(ctx, (await params).id);
  if (!row) return bad("Not found", 404);
  const doc = new URL(req.url).searchParams.get("doc");
  const kind: DeliveryDoc = doc === "pick" || doc === "packing" ? doc : "note";
  return sheetResponse(ctx, await deliverySheet(ctx, row, kind));
}
