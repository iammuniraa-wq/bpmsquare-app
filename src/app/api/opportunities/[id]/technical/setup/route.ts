import { NextRequest } from "next/server";
import { openBidRequest } from "@/lib/tender/technical/gate";
import { refused, reply } from "@/lib/tender/technical/http";
import { saveSetup } from "@/lib/tender/technical/server";

// PUT /api/opportunities/[id]/technical/setup { ask, size, pass_mark?, supervision_people? } -- what kind of bid this is.

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const gate = await openBidRequest(id, true);
  if (!gate.ok) return refused(gate);
  return reply(await saveSetup(gate.req, await request.json().catch(() => null)));
}
