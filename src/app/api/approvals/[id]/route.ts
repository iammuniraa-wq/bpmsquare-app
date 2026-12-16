import { NextResponse, type NextRequest } from "next/server";
import { approvalCaller } from "@/lib/recordApprovals/access";
import { decideApproval } from "@/lib/recordApprovals/server";

// POST { decision: "approved" | "rejected", comment? }: the answer of the person who was asked. Anyone else gets "Not found".
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const c = await approvalCaller();
  if (!c.ok) return NextResponse.json({ error: c.error }, { status: c.status });
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  const r = await decideApproval(c.ctx.admin, c.ctx.session, c.ctx.tenantId, c.ctx.actor, id, body);
  return r.ok ? NextResponse.json(r) : NextResponse.json({ error: r.error }, { status: r.status });
}
