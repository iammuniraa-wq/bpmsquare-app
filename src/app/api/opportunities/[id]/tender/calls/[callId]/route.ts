import { NextResponse, NextRequest } from "next/server";
import { openTenderDealRequest, PENDING_BIDS } from "@/lib/tender/dealAccess";
import { deleteDealCall, patchDealCall } from "@/lib/sales/dealCallsHandlers";

// PATCH  /api/opportunities/[id]/tender/calls/[callId] -- edit a logged contact, or tick its next step off ({ next_step_done: true }).
// DELETE /api/opportunities/[id]/tender/calls/[callId] -- remove it.

const OPTS = { objectType: "opportunity_tenders", pending: PENDING_BIDS };

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string; callId: string }> }) {
  const { id, callId } = await params;
  const gate = await openTenderDealRequest(id, true);
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status });
  return patchDealCall(gate.req, id, callId, request, OPTS);
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string; callId: string }> }) {
  const { id, callId } = await params;
  const gate = await openTenderDealRequest(id, true);
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status });
  return deleteDealCall(gate.req, id, callId, OPTS);
}
