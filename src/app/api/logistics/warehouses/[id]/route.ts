import { NextResponse, type NextRequest } from "next/server";
import { diffForLog, logChange } from "@/lib/changeLog";
import { getAuthUser } from "@/lib/supabase-server";
import { bad, dbFailure, guard, isUuid, type LgCtx } from "@/lib/logistics/server";
import { cleanWarehouse } from "@/lib/logistics/warehouseInput";
import { ensureReceivingBin } from "@/lib/logistics/warehouseServer";

type P = { params: Promise<{ id: string }> };

async function load({ admin, tenantId }: LgCtx, id: string) {
  if (!isUuid(id)) return null;
  const { data } = await admin.from("warehouses").select("*").eq("id", id).eq("tenant_id", tenantId).maybeSingle();
  return data as (Record<string, unknown> & { id: string; code: string; bins_enabled: boolean; origin: string }) | null;
}

export async function GET(_req: NextRequest, { params }: P) {
  const ctx = await guard("warehouses");
  if (ctx instanceof NextResponse) return ctx;
  const row = await load(ctx, (await params).id);
  return row ? NextResponse.json(row) : bad("Not found", 404);
}

export async function PATCH(req: NextRequest, { params }: P) {
  const ctx = await guard("warehouses");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, userId, role } = ctx;
  if (role !== "admin") return bad("Only a workspace admin can change warehouses", 403);
  const before = await load(ctx, (await params).id);
  if (!before) return bad("Not found", 404);
  if (before.origin === "erp") return bad("This warehouse comes from the ERP and is read-only", 409);
  const parsed = cleanWarehouse(await req.json().catch(() => null), false);
  if (!parsed.ok) return bad(parsed.error);
  const patch: Record<string, unknown> = { ...parsed.value, updated_at: new Date().toISOString() };

  if (parsed.value.bins_enabled !== undefined && parsed.value.bins_enabled !== before.bins_enabled) {
    const { data, error } = await admin.from("stock_balances").select("id").eq("tenant_id", tenantId).eq("warehouse_id", before.id).neq("qty", 0).limit(1);
    if (error) return dbFailure(error);
    if (data?.length) return bad("Bins can only be switched while the warehouse holds no stock", 409);
  }
  // There is always exactly one default: it moves by choosing another, never by unticking this one.
  if (parsed.value.is_default === false) delete patch.is_default;
  if (parsed.value.is_default) await admin.from("warehouses").update({ is_default: false }).eq("tenant_id", tenantId).neq("id", before.id);

  const { data, error } = await admin.from("warehouses").update(patch).eq("id", before.id).eq("tenant_id", tenantId).select("*").single();
  if (error) return dbFailure(error, "A warehouse with this code already exists");
  if (parsed.value.bins_enabled) {
    const bin = await ensureReceivingBin(admin, tenantId, before.id);
    if (bin.error) return dbFailure(bin.error);
  }
  const user = await getAuthUser();
  await logChange(admin, { tenantId, objectType: "warehouses", objectId: before.id, objectLabel: before.code, action: "update", actorId: userId, actorEmail: user?.email, changes: diffForLog("warehouses", before, { ...parsed.value }) });
  return NextResponse.json(data);
}

export async function DELETE(_req: NextRequest, { params }: P) {
  const ctx = await guard("warehouses");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, userId, role } = ctx;
  if (role !== "admin") return bad("Only a workspace admin can delete warehouses", 403);
  const before = await load(ctx, (await params).id);
  if (!before) return bad("Not found", 404);
  const { data: used, error: usedError } = await admin.from("stock_movements").select("id").eq("tenant_id", tenantId).eq("warehouse_id", before.id).limit(1);
  if (usedError) return dbFailure(usedError);
  if (used?.length) return bad("This warehouse has stock history. Set it inactive instead.", 409);
  const { error } = await admin.from("warehouses").delete().eq("id", before.id).eq("tenant_id", tenantId);
  if (error) return dbFailure(error);
  const user = await getAuthUser();
  await logChange(admin, { tenantId, objectType: "warehouses", objectId: before.id, objectLabel: before.code, action: "delete", actorId: userId, actorEmail: user?.email });
  return NextResponse.json({ ok: true });
}
