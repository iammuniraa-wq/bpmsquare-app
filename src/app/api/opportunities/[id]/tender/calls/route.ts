import { NextResponse, NextRequest } from "next/server";
import { openTenderDealRequest, PENDING_BIDS } from "@/lib/tender/dealAccess";
import { createDealCall, listDealCalls } from "@/lib/sales/dealCallsHandlers";

// GET  /api/opportunities/[id]/tender/calls -- the calls, meetings, site visits and notes logged on a tender deal, newest first.
// POST /api/opportunities/[id]/tender/calls -- log one. Who logged it is the session's; the workspace is the session's.
// The same handlers serve every deal through /api/opportunities/[id]/calls.

const OPTS = { objectType: "opportunity_tenders", pending: PENDING_BIDS };

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const gate = await openTenderDealRequest(id, false);
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status });
  return listDealCalls(gate.req, id);
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const gate = await openTenderDealRequest(id, true);
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status });
  return createDealCall(gate.req, id, request, OPTS);
}
