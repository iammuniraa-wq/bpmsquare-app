import { NextResponse, type NextRequest } from "next/server";
import { ordersOfPiece } from "@/lib/productionPlan/orderPlacesServer";
import { failureResponse, loadEntries, openPlanRequest, UUID_RE } from "@/lib/productionPlan/server";

// GET /api/production-plan/entries/[id]/orders   -> { orders: [{ id, order_ref, status, sure }], open }: the D365 production orders of one planned piece, from the
// stored read-back. `sure` is false when more than one order of the item can be meant.

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID_RE.test(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const gate = await openPlanRequest();
  if (!gate.ok) return NextResponse.json({ error: gate.error, ...(gate.extra ?? {}) }, { status: gate.status });
  const { admin, tenantId } = gate.req;
  try {
    const { entries } = await loadEntries(admin, tenantId, { ids: [id] });
    if (!entries[0]) return NextResponse.json({ error: "Not found" }, { status: 404 });
    return NextResponse.json(await ordersOfPiece(admin, tenantId, entries[0]));
  } catch (e) {
    return failureResponse(e);
  }
}
