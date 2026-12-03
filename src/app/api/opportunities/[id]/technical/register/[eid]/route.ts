import { NextRequest } from "next/server";
import { openBidRequest } from "@/lib/tender/technical/gate";
import { refused, reply } from "@/lib/tender/technical/http";
import { updateEntry, deleteEntry } from "@/lib/tender/technical/server";

// PATCH, DELETE /api/opportunities/[id]/technical/register/[eid] -- change or remove one internal review entry of this tender.

type Context = { params: Promise<{ id: string; eid: string }> };

export async function PATCH(request: NextRequest, { params }: Context) {
  const { id, eid } = await params;
  const gate = await openBidRequest(id, true);
  if (!gate.ok) return refused(gate);
  return reply(await updateEntry(gate.req, eid, await request.json().catch(() => null)));
}

export async function DELETE(_req: NextRequest, { params }: Context) {
  const { id, eid } = await params;
  const gate = await openBidRequest(id, true);
  if (!gate.ok) return refused(gate);
  return reply(await deleteEntry(gate.req, eid));
}
