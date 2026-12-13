import { NextResponse, NextRequest } from "next/server";
import { openDealRequest, PENDING_CALLS } from "@/lib/sales/dealAccess";
import { createDealCall, listDealCalls } from "@/lib/sales/dealCallsHandlers";

// GET  /api/opportunities/[id]/calls -- the calls, meetings, site visits and notes logged on any deal, newest first.
// POST /api/opportunities/[id]/calls -- log one. Who logged it and the workspace are the session's.

const OPTS = { objectType: "opportunities", pending: PENDING_CALLS };

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const gate = await openDealRequest(id, false);
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status });
  return listDealCalls(gate.req, id);
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const gate = await openDealRequest(id, true);
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status });
  return createDealCall(gate.req, id, request, OPTS);
}
