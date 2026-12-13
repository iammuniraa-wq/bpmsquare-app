import { NextResponse, type NextRequest } from "next/server";
import { getAuthUser } from "@/lib/supabase-server";
import { tenantHasFeature } from "@/lib/tenant";
import { logChange } from "@/lib/changeLog";
import { openDealRequest } from "@/lib/sales/dealAccess";
import { parseEstimationAction, type EstimationColumns } from "@/lib/sales/estimationRequest";
import { estimationRights, PENDING_ESTIMATION } from "@/lib/sales/estimationServer";
import { dealLink, inboxNote, loadNotifyTenant, memberEmails, sendTenderMail } from "@/lib/tender/notify";
import type { Opportunity } from "@/lib/types";

// POST /api/opportunities/[id]/estimation
//   { action: "request", assignee, due?, note? } -- send the deal to an estimator (pipeline edit). The estimator is e-mailed and gets
//                                                   a Nova inbox entry.
//   { action: "ready" }                           -- the estimate is back (the estimator, an estimates editor, an admin). Who asked and
//                                                   the deal owner are told.
//   { action: "cancel" }                          -- withdraw the open request (who asked, the deal owner, an admin).
// The workspace, the deal and the actor are the session's; the assignee is checked to be a member of THIS workspace.

const ESTIMATION_COLS = ["estimation_assignee", "estimation_due", "estimation_note", "estimation_requested_by", "estimation_requested_at", "estimation_ready_at"] as const;

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const gate = await openDealRequest(id, false);
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status });
  const { admin, supabase, tenantId, userId, role } = gate.req;
  if (!(await tenantHasFeature(supabase, tenantId, "estimator"))) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const opp = gate.req.opp as Opportunity & EstimationColumns;
  if (!("estimation_requested_at" in opp)) return NextResponse.json({ error: PENDING_ESTIMATION }, { status: 503 });

  const parsed = parseEstimationAction(await request.json().catch(() => ({})));
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 422 });
  const act = parsed.value;
  const rights = await estimationRights(supabase, { tenantId, userId, role }, opp);
  const label = `${opp.ref ?? ""} ${opp.title}`.trim();
  const user = await getAuthUser();
  const now = new Date().toISOString();

  let patch: Partial<Record<(typeof ESTIMATION_COLS)[number], string | null>>;
  if (act.action === "request") {
    if (!rights.canSend) return NextResponse.json({ error: "You can view this deal but not send it to estimation" }, { status: 403 });
    const { data: member } = await admin.from("tenant_users").select("user_id").eq("tenant_id", tenantId).eq("user_id", act.assignee).maybeSingle();
    if (!member) return NextResponse.json({ error: "That person is not in this workspace" }, { status: 422 });
    patch = { estimation_assignee: act.assignee, estimation_due: act.due, estimation_note: act.note, estimation_requested_by: userId, estimation_requested_at: now, estimation_ready_at: null };
  } else if (act.action === "ready") {
    if (!rights.canReady) return NextResponse.json({ error: opp.estimation_requested_at && !opp.estimation_ready_at ? "Only the estimator, an estimates editor or an admin can say the estimate is ready" : "This deal has no open estimation request" }, { status: opp.estimation_requested_at && !opp.estimation_ready_at ? 403 : 409 });
    patch = { estimation_ready_at: now };
  } else {
    if (!rights.canCancel) return NextResponse.json({ error: opp.estimation_requested_at && !opp.estimation_ready_at ? "Only who asked, the deal owner or an admin can withdraw it" : "This deal has no open estimation request" }, { status: opp.estimation_requested_at && !opp.estimation_ready_at ? 403 : 409 });
    patch = { estimation_assignee: null, estimation_due: null, estimation_note: null, estimation_requested_by: null, estimation_requested_at: null, estimation_ready_at: null };
  }

  const { error } = await admin.from("opportunities").update(patch).eq("id", id).eq("tenant_id", tenantId);
  if (error) {
    const missing = error.code === "42703" || error.code === "PGRST204";
    return NextResponse.json({ error: missing ? PENDING_ESTIMATION : error.message }, { status: missing ? 503 : 500 });
  }

  await logChange(supabase, {
    tenantId, objectType: "opportunities", objectId: id, objectLabel: label, action: "update", actorId: user?.id ?? userId, actorEmail: user?.email,
    changes: act.action === "request"
      ? [{ field: "sent to estimation", from: null, to: `${act.due ? `due ${act.due}` : "no due date"}${act.note ? ` · ${act.note.slice(0, 100)}` : ""}` }]
      : act.action === "ready"
        ? [{ field: "estimate ready", from: null, to: now.slice(0, 10) }]
        : [{ field: "estimation request withdrawn", from: opp.estimation_due ? `due ${opp.estimation_due}` : "open", to: null }],
  });

  // Tell the people concerned. Nothing here fails the request.
  if (act.action !== "cancel") {
    try {
      const tenant = await loadNotifyTenant(admin, tenantId);
      const to = act.action === "request" ? [act.assignee] : [opp.estimation_requested_by, opp.owner_id].filter((x): x is string => !!x && x !== userId);
      const people = await memberEmails(admin, tenantId, [...new Set(to)]);
      if (tenant && people.length > 0) {
        const link = dealLink(tenant, id);
        const who = user?.email ?? "A colleague";
        const subject = act.action === "request" ? `Estimate needed: ${label}` : `Estimate ready: ${label}`;
        const text = act.action === "request"
          ? `${who} sent ${label} to you for estimation${act.due ? `, due ${act.due}` : ""}.${act.note ? `\n\nNote: ${act.note}` : ""}\n\nOpen the deal: ${link}`
          : `The estimate for ${label} is ready.\n\nOpen the deal: ${link}`;
        const emails = people.map((p) => p.email);
        await sendTenderMail(admin, tenant, { to: emails, subject, text, dealId: id, dealLabel: label, actorId: userId, actorEmail: user?.email ?? null });
        await inboxNote(admin, { tenantId, dealId: id, authorId: userId, authorEmail: user?.email ?? null, body: subject, mentionEmails: emails });
      }
    } catch (e) {
      console.error("[estimation] notify failed", (e as Error).message);
    }
  }
  return NextResponse.json({ ok: true });
}
