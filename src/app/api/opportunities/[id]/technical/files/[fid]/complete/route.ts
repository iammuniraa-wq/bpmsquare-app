import { NextRequest } from "next/server";
import { openBidRequest } from "@/lib/tender/technical/gate";
import { refused, reply } from "@/lib/tender/technical/http";
import { completeFile } from "@/lib/tender/technical/files";

// POST /api/opportunities/[id]/technical/files/[fid]/complete -- the bytes are up: check size, type and content, and settle the state.

export const maxDuration = 60;

export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string; fid: string }> }) {
  const { id, fid } = await params;
  const gate = await openBidRequest(id, true);
  if (!gate.ok) return refused(gate);
  return reply(await completeFile(gate.req, fid));
}
