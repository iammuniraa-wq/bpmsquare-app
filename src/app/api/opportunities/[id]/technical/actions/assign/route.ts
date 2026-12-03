import { NextRequest } from "next/server";
import { openBidRequest } from "@/lib/tender/technical/gate";
import { refused, reply } from "@/lib/tender/technical/http";
import { assignActions } from "@/lib/tender/technical/server";

// POST /api/opportunities/[id]/technical/actions/assign { ids, owners? } -- accept suggested lines and give them to people, who are
// each told once (Nova inbox and one e-mail through the tender's mail).

export const maxDuration = 60;

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const gate = await openBidRequest(id, true);
  if (!gate.ok) return refused(gate);
  return reply(await assignActions(gate.req, await request.json().catch(() => null)));
}
