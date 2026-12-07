import { NextResponse, type NextRequest } from "next/server";
import { failResponse, jsonBody } from "@/lib/drawings/http";
import { openRevision } from "@/lib/drawings/open";
import { loadProposal } from "@/lib/drawings/proposalStore";
import { loadCadMapping } from "@/lib/cad/proposalServer";
import { sendSelection } from "@/lib/cad/productServer";
import { approveInFo, refreshFoState } from "@/lib/drawings/foStateServer";
import { getAuthUser } from "@/lib/supabase-server";
import { flagOn } from "@/lib/middleware/ops";

// What D365 says about this revision's BOM and route (approved? active? by whom?), and the one action on it.
// POST { action: "refresh" }  reads D365 and keeps the answer; sets the lock the first time the revision is final.
// POST { action: "approve" }  approves and activates the BOM (and route) in D365 as the connection's approver. A workspace admin, and only when the
//                             connection has an approver; otherwise the answer says a person approves in D365.
// A workspace admin of a workspace with the integration middleware (the same gate as the send). Reads D365; the approval is the only write.

export const maxDuration = 120;

type Ctx = { params: Promise<{ id: string; revId: string }> };

export async function POST(request: NextRequest, { params }: Ctx) {
  const { id, revId } = await params;
  const opened = await openRevision(id, revId, { write: true, admin: true });
  if (!opened.ok) return failResponse(opened);
  const { admin, tenantId, supabase } = opened.req;
  const cfg = await loadCadMapping(admin, tenantId);
  if (!cfg || !(await flagOn(admin, tenantId))) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const body = await jsonBody(request);
  if (body?.action !== "refresh" && body?.action !== "approve") return NextResponse.json({ error: "action must be refresh or approve" }, { status: 422 });
  const loaded = await loadProposal(admin, tenantId, opened.revision.id);
  if (loaded.kind !== "ok") return NextResponse.json({ error: "There is no proposal on this revision." }, { status: 404 });
  const sel = await sendSelection(admin, tenantId, opened.drawing, loaded.stored.proposal);
  if (!sel.ok) return NextResponse.json({ error: sel.error }, { status: 409 });
  const input = { drawingId: opened.drawing.id, revisionId: opened.revision.id, productId: sel.productId, sku: loaded.stored.proposal.base };
  if (body.action === "refresh") {
    const r = await refreshFoState(admin, tenantId, input);
    return r.ok ? NextResponse.json({ row: r.row, approver: r.approver }) : failResponse(r);
  }
  const user = await getAuthUser();
  const r = await approveInFo(admin, supabase, tenantId, { id: user?.id ?? opened.req.userId, email: user?.email ?? null }, opened.drawing, input);
  return r.ok ? NextResponse.json({ row: r.row, approver: r.approver }) : failResponse(r);
}
