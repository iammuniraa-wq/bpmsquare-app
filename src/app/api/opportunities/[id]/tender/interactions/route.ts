import { NextResponse, NextRequest } from "next/server";
import { openTenderDealRequest } from "@/lib/tender/dealAccess";
import { parseCompose } from "@/lib/tender/interactions/rules";
import { loadInteractions, previewClientMessage, sendClientMessage } from "@/lib/tender/interactions/server";
import { technicalSubmitProblem } from "@/lib/tender/technical/gate";

// GET  /api/opportunities/[id]/tender/interactions -- the timeline of email with the client on this tender, newest first (the source
//   email, mail the Inbox filed under the tender, documents sent to the client, emails written here).
// POST /api/opportunities/[id]/tender/interactions { to, subject, body, documents?, preview? } -- write to the client, with the
//   tender's priced BOQ and answer sheet attached if asked. `preview: true` answers with the email as it will go and sends nothing.
//   A send goes through the tender's mail (resolveOutbound: a demo workspace is redirected), is logged under Outbound emails and the
//   change log, and lands on the timeline.
//   The workspace and the sender are the session's; nothing here reads them from the request.

export const maxDuration = 60;

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const gate = await openTenderDealRequest(id, false);
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status });
  return NextResponse.json(await loadInteractions(gate.req), { headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const gate = await openTenderDealRequest(id, true);
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status });
  const body = await request.json().catch(() => ({}));
  const parsed = parseCompose(body);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  if ((body as { preview?: unknown } | null)?.preview === true) {
    const shown = await previewClientMessage(gate.req, parsed.value);
    if (!shown.ok) return NextResponse.json({ error: shown.error }, { status: shown.status });
    return NextResponse.json({ ok: true, preview: shown.preview }, { headers: { "Cache-Control": "private, no-store" } });
  }
  // An email that carries the bid is a send of the bid; an email without documents is ordinary correspondence.
  if (parsed.value.documents.length > 0) {
    const technical = await technicalSubmitProblem(gate.req.admin, gate.req.tenantId, id);
    if (technical) return NextResponse.json({ error: technical }, { status: 409 });
  }
  const sent = await sendClientMessage(gate.req, parsed.value);
  if (!sent.ok) return NextResponse.json({ error: sent.error }, { status: sent.status });
  return NextResponse.json({ ok: true, redirected: sent.redirected, intended: sent.intended }, { status: 201 });
}
