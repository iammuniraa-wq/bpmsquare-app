import { NextResponse, type NextRequest } from "next/server";
import { createAdminSupabase, requireTenantUser } from "@/lib/supabase-server";
import { tenantHasFeature } from "@/lib/tenant";
import { canViewWorkcenter, resolvePermissions } from "@/lib/permissions";
import { loadOrderDetail } from "@/lib/productionVisualize/data";

// GET -> one production order for the Visualize panel: the order, its route jobs, the item BOM and the drawing link. Read only, from the stored
// read-back; the ERP is not called. Tenant, module and workcenter checks come first, and the order is looked up by id AND tenant.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  let auth: Awaited<ReturnType<typeof requireTenantUser>>;
  try {
    auth = await requireTenantUser();
  } catch (e: unknown) {
    const err = e as { status: number; message: string };
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  const { supabase, tenantId, userId, role } = auth;
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!(await tenantHasFeature(supabase, tenantId, "production_visualize"))) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const perms = await resolvePermissions(supabase, tenantId, userId, role);
  if (!canViewWorkcenter(perms, "production_visualize")) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const detail = await loadOrderDetail(createAdminSupabase(), tenantId, id);
  if (!detail) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json(detail);
}
