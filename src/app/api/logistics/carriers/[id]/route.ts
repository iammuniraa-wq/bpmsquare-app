import { NextResponse, type NextRequest } from "next/server";
import { diffForLog, logChange } from "@/lib/changeLog";
import { getAuthUser } from "@/lib/supabase-server";
import { bad, dbFailure, guard, isUuid, type LgCtx } from "@/lib/logistics/server";
import { cleanCarrier } from "@/lib/logistics/carrierInput";

type P = { params: Promise<{ id: string }> };

async function load({ admin, tenantId }: LgCtx, id: string) {
  if (!isUuid(id)) return null;
  const { data } = await admin.from("carriers").select("*").eq("id", id).eq("tenant_id", tenantId).maybeSingle();
  return data as (Record<string, unknown> & { id: string; name: string }) | null;
}

export async function PATCH(req: NextRequest, { params }: P) {
  const ctx = await guard("carriers");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, userId, role } = ctx;
  if (role !== "admin") return bad("Only a workspace admin can change carriers", 403);
  const before = await load(ctx, (await params).id);
  if (!before) return bad("Not found", 404);
  const parsed = await cleanCarrier(await req.json().catch(() => null), false);
  if (!parsed.ok) return bad(parsed.error);
  const { data, error } = await admin.from("carriers").update(parsed.value).eq("id", before.id).eq("tenant_id", tenantId).select("*").single();
  if (error) return dbFailure(error, "A carrier with this name already exists");
  const user = await getAuthUser();
  await logChange(admin, { tenantId, objectType: "carriers", objectId: before.id, objectLabel: before.name, action: "update", actorId: userId, actorEmail: user?.email, changes: diffForLog("carriers", before, parsed.value) });
  return NextResponse.json(data);
}

export async function DELETE(_req: NextRequest, { params }: P) {
  const ctx = await guard("carriers");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, userId, role } = ctx;
  if (role !== "admin") return bad("Only a workspace admin can change carriers", 403);
  const before = await load(ctx, (await params).id);
  if (!before) return bad("Not found", 404);
  const { error } = await admin.from("carriers").delete().eq("id", before.id).eq("tenant_id", tenantId);
  if (error) return dbFailure(error);
  const user = await getAuthUser();
  await logChange(admin, { tenantId, objectType: "carriers", objectId: before.id, objectLabel: before.name, action: "delete", actorId: userId, actorEmail: user?.email });
  return NextResponse.json({ ok: true });
}
