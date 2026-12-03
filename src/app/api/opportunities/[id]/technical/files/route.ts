import { NextRequest } from "next/server";
import { openBidRequest } from "@/lib/tender/technical/gate";
import { refused, reply } from "@/lib/tender/technical/http";
import { startFile } from "@/lib/tender/technical/files";

// POST /api/opportunities/[id]/technical/files { name, size, mime?, kind, requirement_id?, addendum_no? } -- start one upload: the server
// picks the path and answers with a signed upload token for it.

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const gate = await openBidRequest(id, true);
  if (!gate.ok) return refused(gate);
  return reply(await startFile(gate.req, await request.json().catch(() => null)), 201);
}
