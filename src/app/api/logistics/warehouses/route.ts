import { NextResponse, type NextRequest } from "next/server";
import { diffForLog, logChange } from "@/lib/changeLog";
import { getAuthUser } from "@/lib/supabase-server";
import { bad, dbFailure, emptyPending, guard } from "@/lib/logistics/server";
import { cleanWarehouse } from "@/lib/logistics/warehouseInput";
import { ensureReceivingBin } from "@/lib/logistics/warehouseServer";
import { isSchemaPending } from "@/lib/marketing/pending";

export async function GET() {
  const ctx = await guard("warehouses");
  if (ctx instanceof NextResponse) return ctx;
  const { data, error } = await ctx.supabase.from("warehouses").select("*").eq("tenant_id", ctx.tenantId).order("code");
  if (error) return isSchemaPending(error) ? emptyPending() : dbFailure(error);
  return NextResponse.json({ rows: data ?? [], total: (data ?? []).length });
}

export async function POST(req: NextRequest) {
  const ctx = await guard("warehouses");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, userId, role } = ctx;
  if (role !== "admin") return bad("Only a workspace admin can add warehouses", 403);
  const parsed = cleanWarehouse(await req.json().catch(() => null), true);
  if (!parsed.ok) return bad(parsed.error);

  const { data: existing, error: countError } = await admin.from("warehouses").select("id").eq("tenant_id", tenantId).eq("is_default", true).limit(1);
  if (countError) return dbFailure(countError);
  const isDefault = parsed.value.is_default === true || (existing ?? []).length === 0;
  if (isDefault) await admin.from("warehouses").update({ is_default: false }).eq("tenant_id", tenantId).eq("is_default", true);

  const { data, error } = await admin.from("warehouses").insert({ ...parsed.value, is_default: isDefault, tenant_id: tenantId }).select("*").single();
  if (error) return dbFailure(error, "A warehouse with this code already exists");
  const row = data as { id: string; code: string; bins_enabled: boolean };
  if (row.bins_enabled) {
    const bin = await ensureReceivingBin(admin, tenantId, row.id);
    if (bin.error) return dbFailure(bin.error);
  }
  const user = await getAuthUser();
  await logChange(admin, { tenantId, objectType: "warehouses", objectId: row.id, objectLabel: row.code, action: "create", actorId: userId, actorEmail: user?.email, changes: diffForLog("warehouses", {}, parsed.value) });
  return NextResponse.json(data, { status: 201 });
}
