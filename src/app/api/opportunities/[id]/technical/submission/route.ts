import { NextRequest } from "next/server";
import { openBidRequest } from "@/lib/tender/technical/gate";
import { answer, refused, reply } from "@/lib/tender/technical/http";
import { applySubmissionOp, loadSubmission } from "@/lib/tender/technical/server";

// GET  /api/opportunities/[id]/technical/submission -- what still blocks or warns before the bid goes (SubmissionCheck).
// POST { op: "files_checked", value } | { op: "override", reason } | { op: "clear_override" } | { op: "technical_result", result }
//   -> { setup, check }. Overriding and the technical result are for the deal owner or a workspace admin.

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const gate = await openBidRequest(id, false);
  if (!gate.ok) return refused(gate);
  const { check, pending } = await loadSubmission(gate.req);
  return answer(pending ? { ...check, pending } : check);
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const gate = await openBidRequest(id, true);
  if (!gate.ok) return refused(gate);
  return reply(await applySubmissionOp(gate.req, await request.json().catch(() => null)));
}
