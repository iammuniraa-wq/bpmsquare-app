import { NextRequest } from "next/server";
import { openBidRequest } from "@/lib/tender/technical/gate";
import { refused, reply } from "@/lib/tender/technical/http";
import { setAiReading } from "@/lib/tender/technical/server";

// PUT /api/opportunities/[id]/technical/setup/ai-reading { allow } -- the permission to let AI read this tender's documents. Allowing is
// for the deal owner or a workspace admin; who and when are recorded.

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const gate = await openBidRequest(id, true);
  if (!gate.ok) return refused(gate);
  return reply(await setAiReading(gate.req, await request.json().catch(() => null)));
}
