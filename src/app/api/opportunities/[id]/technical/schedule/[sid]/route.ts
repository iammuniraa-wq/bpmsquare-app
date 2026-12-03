import { NextRequest } from "next/server";
import { openBidRequest } from "@/lib/tender/technical/gate";
import { refused, reply } from "@/lib/tender/technical/http";
import { updateActivity, deleteActivity } from "@/lib/tender/technical/server";

// PATCH, DELETE /api/opportunities/[id]/technical/schedule/[sid] -- change or remove one schedule row of this tender.

type Context = { params: Promise<{ id: string; sid: string }> };

export async function PATCH(request: NextRequest, { params }: Context) {
  const { id, sid } = await params;
  const gate = await openBidRequest(id, true);
  if (!gate.ok) return refused(gate);
  return reply(await updateActivity(gate.req, sid, await request.json().catch(() => null)));
}

export async function DELETE(_req: NextRequest, { params }: Context) {
  const { id, sid } = await params;
  const gate = await openBidRequest(id, true);
  if (!gate.ok) return refused(gate);
  return reply(await deleteActivity(gate.req, sid));
}
