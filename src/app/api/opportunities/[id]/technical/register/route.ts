import { NextRequest } from "next/server";
import { openBidRequest } from "@/lib/tender/technical/gate";
import { refused, reply } from "@/lib/tender/technical/http";
import { createEntry } from "@/lib/tender/technical/server";

// POST /api/opportunities/[id]/technical/register -- add a department review, vendor deviation or risk (internal only).

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const gate = await openBidRequest(id, true);
  if (!gate.ok) return refused(gate);
  return reply(await createEntry(gate.req, await request.json().catch(() => null)), 201);
}
