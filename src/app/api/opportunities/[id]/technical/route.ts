import { NextRequest } from "next/server";
import { openBidRequest } from "@/lib/tender/technical/gate";
import { answer, refused } from "@/lib/tender/technical/http";
import { loadWorkspace } from "@/lib/tender/technical/server";

// GET /api/opportunities/[id]/technical -- the whole technical bid of a tender (TechnicalWorkspace). The workspace is the session's.
// Every route under here goes through openBidRequest(): gcc_tender + pipeline + technical_bid, the Pipeline workcenter, a tender of
// this workspace.

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const gate = await openBidRequest(id, false);
  if (!gate.ok) return refused(gate);
  return answer(await loadWorkspace(gate.req));
}
