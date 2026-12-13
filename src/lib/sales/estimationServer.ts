import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadActorNames } from "@/lib/actorNames";
import { resolvePermissions, canEditWorkcenter, canViewWorkcenter } from "@/lib/permissions";
import type { Opportunity } from "@/lib/types";
import { estimationState, type EstimationColumns, type EstimationView } from "./estimationRequest";

// Send to estimation (0278), the server half: who may do what, and the view the deal page draws. The columns live on the deal; a
// deal row without them (0278 pending) answers `pending`, so the button explains instead of failing.

export type EstimationRights = { canSend: boolean; canReady: boolean; canCancel: boolean };

export async function estimationRights(
  supabase: SupabaseClient,
  ctx: { tenantId: string; userId: string; role: "admin" | "member" },
  opp: Opportunity & EstimationColumns,
): Promise<EstimationRights> {
  const perms = await resolvePermissions(supabase, ctx.tenantId, ctx.userId, ctx.role);
  const admin = ctx.role === "admin";
  const state = estimationState(opp);
  const closed = opp.outcome === "won" || opp.outcome === "lost";
  return {
    canSend: !closed && canEditWorkcenter(perms, "pipeline"),
    canReady: state === "open" && (admin || opp.estimation_assignee === ctx.userId || (canViewWorkcenter(perms, "estimates") && canEditWorkcenter(perms, "estimates"))),
    canCancel: state === "open" && (admin || opp.estimation_requested_by === ctx.userId || opp.owner_id === ctx.userId),
  };
}

/** The deal page's Estimation fact and buttons; null when the workspace has no estimator. */
export async function buildEstimationView(
  admin: SupabaseClient,
  supabase: SupabaseClient,
  ctx: { tenantId: string; userId: string; role: "admin" | "member"; estimatorOn: boolean },
  opp: Opportunity & EstimationColumns,
): Promise<EstimationView | null> {
  if (!ctx.estimatorOn) return null;
  const pending = !("estimation_requested_at" in opp);
  const rights = pending ? { canSend: false, canReady: false, canCancel: false } : await estimationRights(supabase, ctx, opp);
  const names = pending ? new Map<string, string>() : await loadActorNames(admin, ctx.tenantId, [opp.estimation_assignee ?? null, opp.estimation_requested_by ?? null]);
  return {
    state: pending ? "none" : estimationState(opp),
    assigneeId: opp.estimation_assignee ?? null,
    assigneeName: opp.estimation_assignee ? names.get(opp.estimation_assignee) ?? null : null,
    due: opp.estimation_due ?? null,
    note: opp.estimation_note ?? null,
    requestedByName: opp.estimation_requested_by ? names.get(opp.estimation_requested_by) ?? null : null,
    requestedAt: opp.estimation_requested_at ?? null,
    readyAt: opp.estimation_ready_at ?? null,
    ...rights,
    // A workspace without the columns can still press the button: it then explains that the database needs 0278.
    canSend: pending ? true : rights.canSend,
    pending,
  };
}

export const PENDING_ESTIMATION = "Send to estimation needs a database update (migration 0278). Ask your administrator to apply it.";

export type OpenEstimationRequest = {
  opportunity_id: string; ref: string | null; title: string; account_name: string | null;
  assignee_id: string | null; assignee_name: string | null; due: string | null; requested_by_name: string | null; note: string | null;
};

/** The Estimates page's "Requested" queue: deals sent to estimation and not yet back, earliest due first. 0278 pending = empty. */
export async function listOpenEstimationRequests(admin: SupabaseClient, tenantId: string): Promise<OpenEstimationRequest[]> {
  const { data, error } = await admin.from("opportunities")
    .select("id, ref, title, estimation_assignee, estimation_due, estimation_note, estimation_requested_by, accounts(name)")
    .eq("tenant_id", tenantId).not("estimation_requested_at", "is", null).is("estimation_ready_at", null)
    .order("estimation_due", { ascending: true, nullsFirst: false }).limit(100);
  if (error || !data) return [];
  type Row = { id: string; ref: string | null; title: string; estimation_assignee: string | null; estimation_due: string | null; estimation_note: string | null; estimation_requested_by: string | null; accounts: { name: string } | { name: string }[] | null };
  const rows = data as unknown as Row[];
  const names = await loadActorNames(admin, tenantId, rows.flatMap((r) => [r.estimation_assignee, r.estimation_requested_by]));
  return rows.map((r) => {
    const acct = Array.isArray(r.accounts) ? r.accounts[0] : r.accounts;
    return {
      opportunity_id: r.id, ref: r.ref, title: r.title, account_name: acct?.name ?? null,
      assignee_id: r.estimation_assignee, assignee_name: r.estimation_assignee ? names.get(r.estimation_assignee) ?? null : null,
      due: r.estimation_due, requested_by_name: r.estimation_requested_by ? names.get(r.estimation_requested_by) ?? null : null, note: r.estimation_note,
    };
  });
}
