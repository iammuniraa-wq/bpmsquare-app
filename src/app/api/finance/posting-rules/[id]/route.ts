import { NextResponse, type NextRequest } from "next/server";
import { diffForLog, logChange } from "@/lib/changeLog";
import { bad, dbFailure, financeGuard, isUuid, readJson } from "@/lib/finance/server";
import { cleanRule } from "@/lib/finance/ruleInput";

type P = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, { params }: P) {
  const ctx = await financeGuard("settings");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, userId, email } = ctx;
  const { id } = await params;
  if (!isUuid(id)) return bad("Not found", 404);
  const { data: before } = await admin.from("fin_posting_rules").select("*").eq("tenant_id", tenantId).eq("id", id).maybeSingle();
  if (!before) return bad("Not found", 404);
  const parsed = await cleanRule(admin, tenantId, { ...before, ...(await readJson(req)) });
  if (!parsed.ok) return bad(parsed.error, 422);
  const { error } = await admin.from("fin_posting_rules").update({ ...parsed.value, updated_at: new Date().toISOString() }).eq("tenant_id", tenantId).eq("id", id);
  if (error) return dbFailure(error);
  await logChange(admin, { tenantId, objectType: "fin_posting_rules", objectId: id, objectLabel: `${parsed.value.event} / ${parsed.value.amount_key}`, action: "update", actorId: userId, actorEmail: email, changes: diffForLog("fin_posting_rules", before as Record<string, unknown>, parsed.value) });
  return NextResponse.json({ ok: true });
}

export async function DELETE(_req: NextRequest, { params }: P) {
  const ctx = await financeGuard("settings");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, userId, email } = ctx;
  const { id } = await params;
  if (!isUuid(id)) return bad("Not found", 404);
  const { data: before } = await admin.from("fin_posting_rules").select("event, amount_key").eq("tenant_id", tenantId).eq("id", id).maybeSingle();
  if (!before) return bad("Not found", 404);
  const { error } = await admin.from("fin_posting_rules").delete().eq("tenant_id", tenantId).eq("id", id);
  if (error) return dbFailure(error);
  await logChange(admin, { tenantId, objectType: "fin_posting_rules", objectId: id, objectLabel: `${before.event} / ${before.amount_key}`, action: "delete", actorId: userId, actorEmail: email });
  return NextResponse.json({ ok: true });
}
