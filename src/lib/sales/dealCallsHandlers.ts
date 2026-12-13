import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getAuthUser } from "@/lib/supabase-server";
import { logChange } from "@/lib/changeLog";
import { isMissingSchema } from "@/lib/tender/server";
import { CALL_KIND_LABEL, CALL_LIMITS, nextStepProblem, parseCallEdit, parseNewCall } from "@/lib/tender/calls";
import { listCalls, withCallCols, writeCallTolerant, type CallRow } from "@/lib/tender/callsServer";

// The logged calls of a deal, one implementation behind two doors: the tender routes (gcc_tender, a tender deal) and the deal routes
// (pipeline, any deal). Each door checks the workspace, the workcenter and the deal first and hands over this context; the workspace
// is always the session's. Ticking a next step off is open to anyone who may edit the deal; editing or removing an entry is for the
// person who logged it and for admins.

export type DealCallsCtx = {
  admin: SupabaseClient;
  supabase: SupabaseClient;
  tenantId: string;
  userId: string;
  role: "admin" | "member";
  opp: { ref: string | null; title: string };
};
export type DealCallsOpts = { objectType: string; pending: string };

const UUID = /^[0-9a-f-]{36}$/i;
const label = (opp: DealCallsCtx["opp"]) => `${opp.ref ?? ""} ${opp.title}`.trim();

export async function listDealCalls(ctx: DealCallsCtx, opportunityId: string) {
  return NextResponse.json(await listCalls(ctx.admin, ctx.tenantId, opportunityId, { userId: ctx.userId, isAdmin: ctx.role === "admin" }));
}

export async function createDealCall(ctx: DealCallsCtx, opportunityId: string, request: NextRequest, opts: DealCallsOpts) {
  const { admin, supabase, tenantId, userId, opp } = ctx;
  const parsed = parseNewCall(await request.json().catch(() => ({})), new Date());
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 422 });
  const problem = nextStepProblem(parsed.value);
  if (problem) return NextResponse.json({ error: problem }, { status: 422 });

  const { count, error: countError } = await admin.from("deal_activities").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId).eq("opportunity_id", opportunityId);
  if (countError) return NextResponse.json({ error: isMissingSchema(countError) ? opts.pending : countError.message }, { status: isMissingSchema(countError) ? 503 : 500 });
  if ((count ?? 0) >= CALL_LIMITS.perDeal) return NextResponse.json({ error: `A deal can hold ${CALL_LIMITS.perDeal} logged contacts` }, { status: 409 });

  const row: Record<string, unknown> = { tenant_id: tenantId, opportunity_id: opportunityId, ...parsed.value, logged_by: userId };
  const { data, error } = await writeCallTolerant((r) => admin.from("deal_activities").insert(r).select("id").maybeSingle(), row);
  if (error) {
    if (isMissingSchema(error)) return NextResponse.json({ error: opts.pending }, { status: 503 });
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  const user = await getAuthUser();
  const v = parsed.value;
  await logChange(supabase, {
    tenantId, objectType: opts.objectType, objectId: opportunityId, objectLabel: label(opp), action: "update",
    actorId: user?.id ?? userId, actorEmail: user?.email,
    changes: [
      { field: `${CALL_KIND_LABEL[v.kind].toLowerCase()} logged${v.changes_quote ? " (changes the quote)" : ""}`, from: null, to: v.summary.slice(0, 120) },
      ...(v.next_step ? [{ field: "next step", from: null, to: `${v.next_step}${v.next_step_due ? ` (due ${v.next_step_due})` : ""}` }] : []),
    ],
  });
  return NextResponse.json({ ok: true, id: (data as { id?: string } | null)?.id ?? null }, { status: 201 });
}

async function loadCall(ctx: DealCallsCtx, opportunityId: string, callId: string) {
  const { data, error } = await withCallCols<CallRow>((cols) => ctx.admin.from("deal_activities").select(cols).eq("id", callId).eq("opportunity_id", opportunityId).eq("tenant_id", ctx.tenantId).maybeSingle() as unknown as PromiseLike<{ data: CallRow | null; error: { code?: string; message?: string } | null }>);
  return { row: data ?? null, error };
}

export async function patchDealCall(ctx: DealCallsCtx, opportunityId: string, callId: string, request: NextRequest, opts: DealCallsOpts) {
  if (!UUID.test(callId)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const { admin, supabase, tenantId, userId, role, opp } = ctx;
  const { row, error: loadError } = await loadCall(ctx, opportunityId, callId);
  if (loadError) return NextResponse.json({ error: isMissingSchema(loadError) ? opts.pending : loadError.message }, { status: isMissingSchema(loadError) ? 503 : 500 });
  if (!row) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const parsed = parseCallEdit(await request.json().catch(() => ({})), new Date());
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 422 });
  const { next_step_done, ...fields } = parsed.value;
  const mine = role === "admin" || row.logged_by === userId;
  if (Object.keys(fields).length > 0 && !mine) return NextResponse.json({ error: "Only the person who logged this, or an admin, can change it" }, { status: 403 });

  const merged = { next_step: "next_step" in fields ? fields.next_step ?? null : row.next_step, next_step_due: "next_step_due" in fields ? fields.next_step_due ?? null : row.next_step_due };
  const problem = nextStepProblem(merged);
  if (problem) return NextResponse.json({ error: problem }, { status: 422 });

  const patch: Record<string, unknown> = { ...fields };
  if (next_step_done !== undefined) patch.next_step_done_at = next_step_done ? new Date().toISOString() : null;
  // A changed next step starts over: it is not done any more.
  if ("next_step" in fields && fields.next_step !== row.next_step && next_step_done === undefined) patch.next_step_done_at = null;

  const { error } = await writeCallTolerant((p) => admin.from("deal_activities").update(p).eq("id", callId).eq("opportunity_id", opportunityId).eq("tenant_id", tenantId), patch);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const user = await getAuthUser();
  const changes = next_step_done !== undefined && Object.keys(fields).length === 0
    ? [{ field: "next step", from: row.next_step, to: next_step_done ? `${row.next_step ?? ""} (done)`.trim() : row.next_step }]
    : Object.entries(fields).map(([field, to]) => ({ field: `${CALL_KIND_LABEL[row.kind].toLowerCase()} ${field}`, from: (row as unknown as Record<string, unknown>)[field] ?? null, to: typeof to === "string" ? to.slice(0, 120) : to }));
  await logChange(supabase, {
    tenantId, objectType: opts.objectType, objectId: opportunityId, objectLabel: label(opp), action: "update",
    actorId: user?.id ?? userId, actorEmail: user?.email, changes,
  });
  return NextResponse.json({ ok: true });
}

export async function deleteDealCall(ctx: DealCallsCtx, opportunityId: string, callId: string, opts: DealCallsOpts) {
  if (!UUID.test(callId)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const { admin, supabase, tenantId, userId, role, opp } = ctx;
  const { row, error: loadError } = await loadCall(ctx, opportunityId, callId);
  if (loadError) return NextResponse.json({ error: isMissingSchema(loadError) ? opts.pending : loadError.message }, { status: isMissingSchema(loadError) ? 503 : 500 });
  if (!row) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (role !== "admin" && row.logged_by !== userId) return NextResponse.json({ error: "Only the person who logged this, or an admin, can remove it" }, { status: 403 });

  const { error } = await admin.from("deal_activities").delete().eq("id", callId).eq("opportunity_id", opportunityId).eq("tenant_id", tenantId);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const user = await getAuthUser();
  await logChange(supabase, {
    tenantId, objectType: opts.objectType, objectId: opportunityId, objectLabel: label(opp), action: "update",
    actorId: user?.id ?? userId, actorEmail: user?.email, changes: [{ field: `${CALL_KIND_LABEL[row.kind].toLowerCase()} removed`, from: row.summary.slice(0, 120), to: null }],
  });
  return new NextResponse(null, { status: 204 });
}
