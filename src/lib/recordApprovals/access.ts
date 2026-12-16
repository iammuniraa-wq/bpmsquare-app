import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminSupabase, getAuthUser, requireTenantUser } from "@/lib/supabase-server";
import { getTenant } from "@/lib/tenant";
import { isDrawingsFlow } from "@/lib/contractProjects/flow";
import { openDrawing } from "@/lib/drawings/open";
import { estimatorAccess } from "@/lib/estimator/server";
import { loadTarget, type Actor, type Fail, type Target } from "./server";
import { isApprovalTarget, type ApprovalRequestRow, type ApprovalTarget } from "./rules";

// Who may touch an approval. Asking, recording and withdrawing need the right to edit the record itself (the drawing's or the estimate's own
// gate). Answering needs to be the person who was asked: they need no role on drawings or estimates, only this one page.

export type ApprovalCtx = { admin: SupabaseClient; session: SupabaseClient; tenantId: string; actor: Actor };
const notFound: Fail = { ok: false, status: 404, error: "Not found" };

/** The signed-in person of a workspace on this flow. Everyone else is told nothing. */
export async function approvalCaller(): Promise<{ ok: true; ctx: ApprovalCtx } | Fail> {
  let who;
  try { who = await requireTenantUser(); } catch (e) { const x = e as { status?: number; message?: string }; return { ok: false, status: x.status ?? 401, error: x.message ?? "Unauthorized" }; }
  if (!isDrawingsFlow((await getTenant())?.config)) return notFound;
  const user = await getAuthUser();
  return { ok: true, ctx: { admin: createAdminSupabase(), session: who.supabase, tenantId: who.tenantId, actor: { id: who.userId, email: user?.email ?? null } } };
}

/** May this person open (or edit) the record the approval is on? Asked of the record's own gate. */
async function recordGate(type: ApprovalTarget, id: string, write: boolean): Promise<Fail | null> {
  if (type === "drawings") { const d = await openDrawing(id, { write }); return d.ok ? null : { ok: false, status: d.status, error: d.error }; }
  try { await estimatorAccess(write ? "edit" : "view"); return null; } catch (e) { const x = e as { status?: number; message?: string }; return { ok: false, status: x.status ?? 403, error: x.message ?? "Forbidden" }; }
}

export async function openTarget(type: unknown, id: unknown): Promise<{ ok: true; ctx: ApprovalCtx; target: Target } | Fail> {
  const c = await approvalCaller();
  if (!c.ok) return c;
  if (!isApprovalTarget(type) || typeof id !== "string") return { ok: false, status: 400, error: "Say which record this is about" };
  const denied = await recordGate(type, id, true);
  if (denied) return denied;
  const target = await loadTarget(c.ctx.admin, c.ctx.tenantId, type, id);
  return target ? { ok: true, ctx: c.ctx, target } : notFound;
}

/** The asked person and the one who asked may read the request; so may anyone who can open the record. */
export async function mayReadRequest(r: ApprovalRequestRow, userId: string): Promise<boolean> {
  if (r.asked_of === userId || r.requested_by === userId) return true;
  return (await recordGate(r.object_type as ApprovalTarget, r.object_id, false)) === null;
}
