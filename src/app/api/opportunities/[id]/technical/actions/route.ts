import { NextRequest } from "next/server";
import { openBidRequest } from "@/lib/tender/technical/gate";
import { refused, reply } from "@/lib/tender/technical/http";
import { createAction } from "@/lib/tender/technical/server";

// POST /api/opportunities/[id]/technical/actions -- add a line to the bid breakdown by hand.

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const gate = await openBidRequest(id, true);
  if (!gate.ok) return refused(gate);
  return reply(await createAction(gate.req, await request.json().catch(() => null)), 201);
}
