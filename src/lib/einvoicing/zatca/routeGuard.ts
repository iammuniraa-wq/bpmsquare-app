import "server-only";
import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminSupabase, getAuthUser, requireTenantUser } from "@/lib/supabase-server";
import { logChange } from "@/lib/changeLog";
import { loadEinvoiceTenant, type EinvoiceTenant } from "../server";
import { sellerFromEntity } from "../parties";
import type { EinvoiceSeller } from "../rules";
import { SupabaseZatcaStore } from "./supabaseStore";
import type { UnitRow } from "./types";

// The guard every ZATCA admin route shares (design 11): requireTenantUser() first, admin only, 404 for a workspace
// without e-invoicing, then the service-role client. tenantId comes from requireTenantUser() and nowhere else.

export type ZatcaAdmin = {
  admin: SupabaseClient;
  tenantId: string;
  userId: string;
  email: string | null;
  tenant: EinvoiceTenant;
  store: SupabaseZatcaStore;
};

export async function zatcaAdminGuard(opts: { adminOnly?: boolean } = {}): Promise<{ error: NextResponse } | ZatcaAdmin> {
  try {
    const { tenantId, userId, role } = await requireTenantUser();
    if (opts.adminOnly !== false && role !== "admin") return { error: NextResponse.json({ error: "Admins only" }, { status: 403 }) };
    const admin = createAdminSupabase();
    const tenant = await loadEinvoiceTenant(admin, tenantId);
    if (!tenant.on) return { error: NextResponse.json({ error: "Not found" }, { status: 404 }) };
    const user = await getAuthUser();
    return { admin, tenantId, userId, email: user?.email ?? null, tenant, store: new SupabaseZatcaStore(admin, tenantId) };
  } catch (e: unknown) {
    const err = e as { status?: number; message?: string };
    return { error: NextResponse.json({ error: err.message ?? "Unauthorized" }, { status: err.status ?? 401 }) };
  }
}

/** The unit from the path, verified against the tenant (the store's read is .eq("tenant_id")). */
export async function unitOr404(g: ZatcaAdmin, id: string): Promise<{ error: NextResponse } | { unit: UnitRow }> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { error: NextResponse.json({ error: "Not found" }, { status: 404 }) };
  const unit = await g.store.getUnit(id);
  if (!unit) return { error: NextResponse.json({ error: "Not found" }, { status: 404 }) };
  return { unit };
}

/** The seller of a unit: the tenant's own entity with that key, or null when it was removed. */
export function sellerOf(tenant: EinvoiceTenant, sellerKey: string): EinvoiceSeller | null {
  const entity = sellerKey ? tenant.entities.find((e) => e.id === sellerKey) : null;
  return entity ? sellerFromEntity(entity) : null;
}

export async function logUnit(g: ZatcaAdmin, unit: Pick<UnitRow, "id" | "seller_key" | "environment">, what: string, sellerName?: string | null) {
  await logChange(g.admin, {
    tenantId: g.tenantId, objectType: "einvoice_unit", objectId: unit.id,
    objectLabel: `${sellerName ?? unit.seller_key} (${unit.environment})`, action: "update",
    actorId: g.userId, actorEmail: g.email, changes: [{ field: "ZATCA", from: null, to: what }],
  });
}

export const pendingResponse = () => NextResponse.json({ error: "Needs a database update (0295_zatca_direct.sql).", needsDatabaseUpdate: true }, { status: 503 });
