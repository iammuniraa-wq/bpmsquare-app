import { NextResponse, type NextRequest } from "next/server";
import { approvalCaller, mayReadRequest } from "@/lib/recordApprovals/access";
import { approvalFileUrl, loadRequest, loadTarget } from "@/lib/recordApprovals/server";
import type { ApprovalTarget } from "@/lib/recordApprovals/rules";

// GET ?what=record | proof: sends the browser to a five-minute link of the drawing the request is about, or of the proof that was attached.
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const gone = NextResponse.json({ error: "Not found" }, { status: 404 });
  const c = await approvalCaller();
  if (!c.ok) return NextResponse.json({ error: c.error }, { status: c.status });
  const r = await loadRequest(c.ctx.admin, c.ctx.tenantId, id);
  if (!r || !(await mayReadRequest(r, c.ctx.actor.id))) return gone;
  const t = await loadTarget(c.ctx.admin, c.ctx.tenantId, r.object_type as ApprovalTarget, r.object_id);
  const file = t ? await approvalFileUrl(c.ctx.admin, c.ctx.tenantId, r, t, new URL(request.url).searchParams.get("what") === "proof" ? "proof" : "record") : null;
  return file ? NextResponse.redirect(file.url) : gone;
}
