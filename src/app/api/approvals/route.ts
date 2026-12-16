import { NextResponse, type NextRequest } from "next/server";
import { listMembersForPicker } from "@/lib/sales/opportunityServer";
import { tenantToday } from "@/lib/tenantClock";
import { openTarget } from "@/lib/recordApprovals/access";
import { PROOF_MAX_BYTES, recordInput } from "@/lib/recordApprovals/rules";
import { askApproval, recordApproval, withdrawApproval } from "@/lib/recordApprovals/server";

// The optional approval of a drawing revision or an estimate's price (config.contract_project_flow, migration 0280).
// GET  ?object_type=&object_id=  -> { members, me, today } for the two panels.
// POST { object_type, object_id, action: "ask", asked_of, note }            -> { id, told }
// POST { ..., action: "withdraw" }                                          -> { ok }
// POST multipart { ..., action: "record", member_id | name, via, on, answer, comment, proof? } -> { id }
// Needs the right to edit the record. The asked person answers at /api/approvals/[id].

const answer = (r: { ok: boolean; status?: number; error?: string }) => (r.ok ? NextResponse.json(r) : NextResponse.json({ error: r.error }, { status: r.status }));

export async function GET(request: NextRequest) {
  const q = new URL(request.url).searchParams;
  const o = await openTarget(q.get("object_type"), q.get("object_id"));
  if (!o.ok) return answer(o);
  const members = await listMembersForPicker(o.ctx.admin, o.ctx.tenantId);
  return NextResponse.json({ members, me: o.ctx.actor.id, today: await tenantToday(o.ctx.tenantId) });
}

export async function POST(request: NextRequest) {
  let body: Record<string, unknown> | null = null;
  let file: File | null = null;
  if ((request.headers.get("content-type") ?? "").startsWith("multipart/form-data")) {
    const form = await request.formData().catch(() => null);
    if (form) { const f = form.get("proof"); file = f instanceof File && f.size > 0 ? f : null; body = Object.fromEntries([...form].filter(([k]) => k !== "proof")); }
  } else body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  const o = await openTarget(body.object_type, body.object_id);
  if (!o.ok) return answer(o);
  const { admin, session, tenantId, actor } = o.ctx;
  if (body.action === "ask") return answer(await askApproval(admin, session, tenantId, actor, o.target, body));
  if (body.action === "withdraw") return answer(await withdrawApproval(admin, session, tenantId, actor, o.target));
  if (body.action === "record") {
    const v = recordInput(body, await tenantToday(tenantId));
    if (!v.ok) return NextResponse.json({ error: v.error }, { status: 422 });
    if (file && file.size > PROOF_MAX_BYTES) return NextResponse.json({ error: "The proof is larger than 4 MB" }, { status: 422 });
    return answer(await recordApproval(admin, session, tenantId, actor, o.target, v.value, file ? { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) } : null));
  }
  return NextResponse.json({ error: "Unknown action" }, { status: 400 });
}
