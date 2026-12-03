import { NextRequest } from "next/server";
import { openBidRequest } from "@/lib/tender/technical/gate";
import { refused, reply } from "@/lib/tender/technical/http";
import { updateRequirement, deleteRequirement } from "@/lib/tender/technical/server";

// PATCH, DELETE /api/opportunities/[id]/technical/requirements/[rid] -- change or remove one requirement of this tender.

type Context = { params: Promise<{ id: string; rid: string }> };

export async function PATCH(request: NextRequest, { params }: Context) {
  const { id, rid } = await params;
  const gate = await openBidRequest(id, true);
  if (!gate.ok) return refused(gate);
  return reply(await updateRequirement(gate.req, rid, await request.json().catch(() => null)));
}

export async function DELETE(_req: NextRequest, { params }: Context) {
  const { id, rid } = await params;
  const gate = await openBidRequest(id, true);
  if (!gate.ok) return refused(gate);
  return reply(await deleteRequirement(gate.req, rid));
}
