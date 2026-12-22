import { NextResponse, type NextRequest } from "next/server";
import { requireTenantUser, createAdminSupabase } from "@/lib/supabase-server";
import { assertObjectFeature } from "@/lib/objectFeatures";
import { readPurchaseOrders } from "@/lib/connectors/d365/purchaseOrders";
import { PO_NUMBER_RE } from "@/lib/connectors/d365/purchaseOrderMap";

export const runtime = "nodejs";
export const maxDuration = 120;

// POST /api/purchase-orders/from-d365 { number? } -- read one order by number, or the recent window.
// -> { added, updated, skipped, issues, id }. Any member of a workspace with Purchasing, like the other PO writes.
export async function POST(request: NextRequest) {
  let tenantId, userId;
  try {
    ({ tenantId, userId } = await requireTenantUser());
  } catch (e: unknown) {
    const err = e as { status: number; message: string };
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  const gate = await assertObjectFeature(tenantId, "purchase_orders");
  if (gate) return gate;

  const body = (await request.json().catch(() => ({}))) as { number?: unknown };
  const number = typeof body.number === "string" ? body.number.trim() : "";
  if (number && !PO_NUMBER_RE.test(number)) return NextResponse.json({ error: "That is not a purchase order number." }, { status: 400 });

  const now = Date.now();
  const r = await readPurchaseOrders(createAdminSupabase(), tenantId, { number: number || undefined, userId, deadline: now + 90_000, hardDeadline: now + 110_000 });
  if (r.notConnected) return NextResponse.json({ error: r.error }, { status: 409 });
  if (r.error) return NextResponse.json({ error: r.error }, { status: 502 });
  if (number && r.ids.length === 0) return NextResponse.json({ error: r.issues[0] ?? "The order could not be read." }, { status: 422 });
  return NextResponse.json({ added: r.added, updated: r.updated, skipped: r.skipped, issues: r.issues, id: number ? r.ids[0] : null });
}
