import { NextRequest } from "next/server";
import { openBidRequest } from "@/lib/tender/technical/gate";
import { refused, reply } from "@/lib/tender/technical/http";
import { updateAction } from "@/lib/tender/technical/server";

// PATCH /api/opportunities/[id]/technical/actions/[aid] -- edit a line of the breakdown, or decide it (status open, done, dismissed).
// There is no delete: a line that is not wanted is dismissed.

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string; aid: string }> }) {
  const { id, aid } = await params;
  const gate = await openBidRequest(id, true);
  if (!gate.ok) return refused(gate);
  return reply(await updateAction(gate.req, aid, await request.json().catch(() => null)));
}
