import { NextResponse, type NextRequest } from "next/server";
import { diffForLog, logChange } from "@/lib/changeLog";
import { getAuthUser } from "@/lib/supabase-server";
import { bad, dbFailure, guard, isUuid, ownsRow } from "@/lib/logistics/server";
import { readLogisticsSettings } from "@/lib/logistics/settings";
import { listMembersForPicker } from "@/lib/sales/opportunityServer";
import { isSchemaPending } from "@/lib/marketing/pending";

export async function GET() {
  const ctx = await guard("warehouses");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, role, settings, controller } = ctx;
  const [wh, members] = await Promise.all([
    admin.from("warehouses").select("id, code, name, bins_enabled, is_default, status").eq("tenant_id", tenantId).order("code"),
    role === "admin" ? listMembersForPicker(admin, tenantId) : Promise.resolve([]),
  ]);
  return NextResponse.json({
    settings, can_setup: role === "admin", controller,
    warehouses: wh.data ?? [], members,
    needsDatabaseUpdate: isSchemaPending(wh.error),
  });
}

export async function PUT(req: NextRequest) {
  const ctx = await guard("warehouses");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, userId, role, settings } = ctx;
  if (role !== "admin") return bad("Only a workspace admin can change logistics settings", 403);
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return bad("Nothing to save");
  const next = readLogisticsSettings({ logistics: { ...settings, ...body } });

  if (next.default_warehouse_id && !(await ownsRow(admin, tenantId, "warehouses", next.default_warehouse_id))) return bad("Warehouse not found", 422);
  if (next.controller_user_ids.length > 0) {
    const { data } = await admin.from("tenant_users").select("user_id").eq("tenant_id", tenantId).in("user_id", next.controller_user_ids.filter(isUuid));
    const known = new Set((data ?? []).map((r) => (r as { user_id: string }).user_id));
    next.controller_user_ids = next.controller_user_ids.filter((id) => known.has(id));
  }
  if (next.stock_owner === "erp" && settings.stock_owner !== "erp") {
    const { data, error } = await admin.from("stock_balances").select("id").eq("tenant_id", tenantId).neq("qty", 0).limit(1);
    if (error && !isSchemaPending(error)) return dbFailure(error);
    if (data?.length) return bad("The ERP can only take over while no stock is kept here", 409);
  }

  const { data: row, error: readError } = await admin.from("tenants").select("config").eq("id", tenantId).maybeSingle();
  if (readError) return dbFailure(readError);
  const config = ((row as { config?: Record<string, unknown> } | null)?.config ?? {}) as Record<string, unknown>;
  const { error } = await admin.from("tenants").update({ config: { ...config, logistics: next } }).eq("id", tenantId);
  if (error) return dbFailure(error);

  const user = await getAuthUser();
  await logChange(admin, {
    tenantId, objectType: "logistics_settings", objectId: tenantId, objectLabel: "Logistics settings", action: "update",
    actorId: userId, actorEmail: user?.email, changes: diffForLog("logistics_settings", settings, next),
  });
  return NextResponse.json({ settings: next });
}
