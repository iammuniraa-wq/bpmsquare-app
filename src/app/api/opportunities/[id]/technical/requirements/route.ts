import { NextRequest } from "next/server";
import { openBidRequest } from "@/lib/tender/technical/gate";
import { refused, reply } from "@/lib/tender/technical/http";
import { createRequirement } from "@/lib/tender/technical/server";

// POST /api/opportunities/[id]/technical/requirements -- add one thing the client asks the bidder to show.

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const gate = await openBidRequest(id, true);
  if (!gate.ok) return refused(gate);
  return reply(await createRequirement(gate.req, await request.json().catch(() => null)), 201);
}
