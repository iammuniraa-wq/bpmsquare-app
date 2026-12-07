import { NextResponse, type NextRequest } from "next/server";
import { inboxAccess, errorResponse, loadEmailForViewer } from "@/lib/inbox/server";
import { generateSummary, loadCachedSummary, summaryOffered } from "@/lib/inbox/aiSummaryServer";

export const maxDuration = 60;

// GET  /api/inbox/emails/[id]/summary  the cached AI summary of an enquiry email, or { summary: null }. Costs nothing.
// POST /api/inbox/emails/[id]/summary  make it (once: a second call returns the cached one and bills nothing). Edit access.
// Only a message of a channel the person is on the team of; the workspace needs AI on. Same 404 as the message itself.

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await inboxAccess(false);
    const { id } = await params;
    const found = await loadEmailForViewer(ctx, id);
    if (!found) return NextResponse.json({ error: "Message not found" }, { status: 404 });
    const c = await loadCachedSummary(ctx, id);
    return NextResponse.json({ offered: summaryOffered(ctx) && !c.pending, summary: c.stored?.summary ?? null, at: c.stored?.at ?? null });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await inboxAccess(true);
    const { id } = await params;
    const found = await loadEmailForViewer(ctx, id);
    if (!found) return NextResponse.json({ error: "Message not found" }, { status: 404 });
    const r = await generateSummary(ctx, found.email);
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
    return NextResponse.json({ summary: r.summary, at: r.at, cached: r.cached });
  } catch (e) {
    return errorResponse(e);
  }
}
