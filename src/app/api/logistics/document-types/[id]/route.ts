import { NextResponse, type NextRequest } from "next/server";
import { diffForLog, logChange } from "@/lib/changeLog";
import { getAuthUser } from "@/lib/supabase-server";
import { bad, dbFailure, guard, isUuid, type LgCtx } from "@/lib/logistics/server";
import { cleanDocType } from "@/lib/logistics/docTypes";

type P = { params: Promise<{ id: string }> };

async function load({ admin, tenantId }: LgCtx, id: string) {
  if (!isUuid(id)) return null;
  const { data } = await admin.from("logistics_document_types").select("*").eq("id", id).eq("tenant_id", tenantId).maybeSingle();
  return data as (Record<string, unknown> & { id: string; name: string; object: string; kind: string }) | null;
}

export async function PATCH(req: NextRequest, { params }: P) {
  const ctx = await guard("logistics_document_types");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, userId, role } = ctx;
  if (role !== "admin") return bad("Only a workspace admin can change document types", 403);
  const before = await load(ctx, (await params).id);
  if (!before) return bad("Not found", 404);
  const parsed = cleanDocType({ ...before, ...((await req.json().catch(() => ({}))) as object) });
  if (!parsed.ok) return bad(parsed.error);
  const v = parsed.value;
  if (v.is_default) await admin.from("logistics_document_types").update({ is_default: false }).eq("tenant_id", tenantId).eq("object", v.object).eq("kind", v.kind).neq("id", before.id);
  const { data, error } = await admin.from("logistics_document_types").update({ ...v, updated_at: new Date().toISOString() }).eq("id", before.id).eq("tenant_id", tenantId).select("*").single();
  if (error) return dbFailure(error, "A type with this name already exists");
  const user = await getAuthUser();
  await logChange(admin, { tenantId, objectType: "logistics_settings", objectId: before.id, objectLabel: v.name, action: "update", actorId: userId, actorEmail: user?.email, changes: diffForLog("logistics_document_types", before, v) });
  return NextResponse.json(data);
}

export async function DELETE(_req: NextRequest, { params }: P) {
  const ctx = await guard("logistics_document_types");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, userId, role } = ctx;
  if (role !== "admin") return bad("Only a workspace admin can change document types", 403);
  const before = await load(ctx, (await params).id);
  if (!before) return bad("Not found", 404);
  const { error } = await admin.from("logistics_document_types").delete().eq("id", before.id).eq("tenant_id", tenantId);
  if (error) return dbFailure(error);
  const user = await getAuthUser();
  await logChange(admin, { tenantId, objectType: "logistics_settings", objectId: before.id, objectLabel: before.name, action: "delete", actorId: userId, actorEmail: user?.email });
  return NextResponse.json({ ok: true });
}
