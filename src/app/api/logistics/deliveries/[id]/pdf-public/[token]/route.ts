import { NextResponse, type NextRequest } from "next/server";
import { createAdminSupabase } from "@/lib/supabase-server";
import { verifyDeliveryToken } from "@/lib/logistics/deliveryPublicLink";
import { deliverySheet } from "@/lib/logistics/deliverySheet";
import { sheetResponse } from "@/lib/logistics/pdfResponse";
import type { DeliveryRow } from "@/lib/logistics/deliveryServer";
import type { LgCtx } from "@/lib/logistics/server";

export const runtime = "nodejs";
export const maxDuration = 60;

// No session: the signed token is the credential and names one delivery; everything read after it is scoped to that
// delivery's own workspace, which must still own Logistics.
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string; token: string }> }) {
  const { id, token } = await params;
  const gone = () => NextResponse.json({ error: "This link is invalid or has expired." }, { status: 404 });
  if (!verifyDeliveryToken(id, token)) return gone();
  const admin = createAdminSupabase();
  const { data } = await admin.from("deliveries").select("*").eq("id", id).maybeSingle();
  const row = data as (DeliveryRow & { tenant_id: string }) | null;
  if (!row || row.status === "cancelled") return gone();
  const { data: tenant } = await admin.from("tenants").select("features").eq("id", row.tenant_id).maybeSingle();
  if (!(tenant?.features as { logistics?: boolean } | undefined)?.logistics) return gone();
  const ctx = { admin, supabase: admin, tenantId: row.tenant_id } as unknown as LgCtx;
  return sheetResponse(ctx, await deliverySheet(ctx, row, "note"));
}
