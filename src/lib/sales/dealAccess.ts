import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireTenantUser, createAdminSupabase } from "@/lib/supabase-server";
import { tenantHasFeature } from "@/lib/tenant";
import { resolvePermissions, canViewWorkcenter, canEditWorkcenter } from "@/lib/permissions";
import { loadOpportunity } from "./opportunityServer";

// The door for routes that act on any deal (calls, send to estimation): the pipeline flag, the caller's view (or edit, for a write)
// of the Pipeline workcenter, and a deal of THIS workspace. The flag is read before any table is touched; a miss on the workspace or
// the deal is the same 404; the workspace always comes from the session, never from the request.

export type DealRequest = {
  admin: SupabaseClient;
  supabase: SupabaseClient;
  tenantId: string;
  userId: string;
  role: "admin" | "member";
  opp: NonNullable<Awaited<ReturnType<typeof loadOpportunity>>>;
};

export async function openDealRequest(opportunityId: string, write: boolean): Promise<{ ok: true; req: DealRequest } | { ok: false; status: number; error: string }> {
  let ctx;
  try {
    ctx = await requireTenantUser();
  } catch (e: unknown) {
    const err = e as { status?: number; message?: string };
    return { ok: false, status: err.status ?? 401, error: err.message ?? "Unauthorized" };
  }
  const { supabase, tenantId, userId, role } = ctx;
  const notFound = { ok: false as const, status: 404, error: "Not found" };
  if (!(await tenantHasFeature(supabase, tenantId, "pipeline"))) return notFound;
  const perms = await resolvePermissions(supabase, tenantId, userId, role);
  if (!canViewWorkcenter(perms, "pipeline")) return notFound;
  if (!/^[0-9a-f-]{36}$/i.test(opportunityId)) return notFound;
  const admin = createAdminSupabase();
  const opp = await loadOpportunity(admin, tenantId, opportunityId);
  if (!opp) return notFound;
  if (write && !canEditWorkcenter(perms, "pipeline")) return { ok: false, status: 403, error: "You can view this deal but not change it" };
  return { ok: true, req: { admin, supabase, tenantId, userId, role, opp } };
}

export const PENDING_CALLS = "Logged calls need a database update (migration 0225). Ask your administrator to apply it.";
