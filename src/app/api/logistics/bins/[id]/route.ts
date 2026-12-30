import { NextResponse, type NextRequest } from "next/server";
import { diffForLog, logChange } from "@/lib/changeLog";
import { getAuthUser } from "@/lib/supabase-server";
import { bad, dbFailure, guard, isUuid, type LgCtx } from "@/lib/logistics/server";
import { BIN_KINDS } from "@/lib/logistics/types";

type P = { params: Promise<{ id: string }> };

async function load({ admin, tenantId }: LgCtx, id: string) {
  if (!isUuid(id)) return null;
  const { data } = await admin.from("warehouse_bins").select("*").eq("id", id).eq("tenant_id", tenantId).maybeSingle();
  return data as (Record<string, unknown> & { id: string; warehouse_id: string; code: string }) | null;
}

export async function PATCH(req: NextRequest, { params }: P) {
  const ctx = await guard("warehouse_bins");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, userId, role } = ctx;
  if (role !== "admin") return bad("Only a workspace admin can change bins", 403);
  const before = await load(ctx, (await params).id);
  if (!before) return bad("Not found", 404);
  const b = await req.json().catch(() => ({}));
  const patch: Record<string, unknown> = {};
  if ("zone" in b) patch.zone = String(b.zone ?? "").trim().slice(0, 40) || null;
  if (BIN_KINDS.includes(b.kind)) patch.kind = b.kind;
  if (typeof b.is_blocked === "boolean") patch.is_blocked = b.is_blocked;
  if (Number.isInteger(b.pick_sequence)) patch.pick_sequence = b.pick_sequence;
  if (Object.keys(patch).length === 0) return bad("Nothing to save");
  const { data, error } = await admin.from("warehouse_bins").update(patch).eq("id", before.id).eq("tenant_id", tenantId).select("*").single();
  if (error) return dbFailure(error);
  const user = await getAuthUser();
  await logChange(admin, { tenantId, objectType: "warehouses", objectId: before.warehouse_id, objectLabel: before.code, action: "update", actorId: userId, actorEmail: user?.email, changes: diffForLog("warehouses", before, patch) });
  return NextResponse.json(data);
}

export async function DELETE(_req: NextRequest, { params }: P) {
  const ctx = await guard("warehouse_bins");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, userId, role } = ctx;
  if (role !== "admin") return bad("Only a workspace admin can delete bins", 403);
  const before = await load(ctx, (await params).id);
  if (!before) return bad("Not found", 404);
  const { data: wh } = await admin.from("warehouses").select("receiving_bin_id").eq("id", before.warehouse_id).eq("tenant_id", tenantId).maybeSingle();
  if ((wh as { receiving_bin_id?: string } | null)?.receiving_bin_id === before.id) return bad("The receiving bin cannot be deleted", 409);
  const { error } = await admin.from("warehouse_bins").delete().eq("id", before.id).eq("tenant_id", tenantId);
  if (error) return dbFailure(error);
  const user = await getAuthUser();
  await logChange(admin, { tenantId, objectType: "warehouses", objectId: before.warehouse_id, action: "update", actorId: userId, actorEmail: user?.email, changes: [{ field: "bin deleted", from: before.code, to: null }] });
  return NextResponse.json({ ok: true });
}
