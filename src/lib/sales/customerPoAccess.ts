import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminSupabase, getAuthUser, requireTenantUser } from "@/lib/supabase-server";
import { canEditWorkcenter, canViewWorkcenter, resolvePermissions } from "@/lib/permissions";
import type { TenantConfig, TenantFeatures } from "@/lib/constants";

// Who may see and record a customer PO: the workspace owns the Pipeline module (404 otherwise, so the endpoint does not
// advertise itself) and the person's role may view (read) or edit (record) the Pipeline workcenter.

export type PoCtx = {
  admin: SupabaseClient;
  tenantId: string;
  userId: string;
  email: string | null;
  features: Partial<TenantFeatures>;
  config: Partial<TenantConfig>;
};

export async function poAccess(edit: boolean): Promise<PoCtx> {
  const a = await requireTenantUser();
  const admin = createAdminSupabase();
  const { data } = await admin.from("tenants").select("features, config").eq("id", a.tenantId).maybeSingle();
  const features = (data?.features ?? {}) as Partial<TenantFeatures>;
  if (!features.pipeline) throw { status: 404, message: "Not found" };
  const perms = await resolvePermissions(a.supabase, a.tenantId, a.userId, a.role);
  if (!(edit ? canEditWorkcenter(perms, "pipeline") : canViewWorkcenter(perms, "pipeline"))) throw { status: 403, message: "Forbidden" };
  const user = await getAuthUser();
  return { admin, tenantId: a.tenantId, userId: a.userId, email: user?.email ?? null, features, config: (data?.config ?? {}) as Partial<TenantConfig> };
}
