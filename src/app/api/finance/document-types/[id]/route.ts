import { NextResponse, type NextRequest } from "next/server";
import { diffForLog, logChange } from "@/lib/changeLog";
import { bad, dbFailure, financeGuard, isUuid, readJson } from "@/lib/finance/server";
import { cleanDocType } from "@/lib/finance/docTypes";

type P = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, { params }: P) {
  const ctx = await financeGuard("settings");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, userId, email } = ctx;
  const { id } = await params;
  if (!isUuid(id)) return bad("Not found", 404);
  const { data: before } = await admin.from("fin_document_types").select("object, kind, name, prefix, settings, required_fields, active, sort_order").eq("tenant_id", tenantId).eq("id", id).maybeSingle();
  if (!before) return bad("Not found", 404);
  const parsed = cleanDocType({ ...before, ...(await readJson(req)), object: before.object, kind: before.kind });
  if (!parsed.ok) return bad(parsed.error, 422);
  const { error } = await admin.from("fin_document_types").update({ ...parsed.value, updated_at: new Date().toISOString() }).eq("tenant_id", tenantId).eq("id", id);
  if (error) return dbFailure(error, "A type with this name exists");
  await logChange(admin, { tenantId, objectType: "finance_settings", objectId: id, objectLabel: `Type ${parsed.value.name}`, action: "update", actorId: userId, actorEmail: email, changes: diffForLog("finance_settings", before as Record<string, unknown>, parsed.value) });
  return NextResponse.json({ ok: true });
}

export async function DELETE(_req: NextRequest, { params }: P) {
  const ctx = await financeGuard("settings");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, userId, email } = ctx;
  const { id } = await params;
  if (!isUuid(id)) return bad("Not found", 404);
  const { data: before } = await admin.from("fin_document_types").select("name, is_default").eq("tenant_id", tenantId).eq("id", id).maybeSingle();
  if (!before) return bad("Not found", 404);
  if (before.is_default) return bad("A default type cannot be deleted; switch it off instead", 409);
  const { error } = await admin.from("fin_document_types").delete().eq("tenant_id", tenantId).eq("id", id);
  if (error) return dbFailure(error, "This type is in use; switch it off instead");
  await logChange(admin, { tenantId, objectType: "finance_settings", objectId: id, objectLabel: `Type ${before.name}`, action: "delete", actorId: userId, actorEmail: email });
  return NextResponse.json({ ok: true });
}
