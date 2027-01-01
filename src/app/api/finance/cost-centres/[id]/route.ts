import { NextResponse, type NextRequest } from "next/server";
import { diffForLog, logChange } from "@/lib/changeLog";
import { bad, dbFailure, financeGuard, isUuid, readJson } from "@/lib/finance/server";
import { cleanCostCentre } from "@/lib/finance/costCentres";

type P = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, { params }: P) {
  const ctx = await financeGuard("ledger", "fin_cost_centres");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, userId, email, controller } = ctx;
  if (!controller) return bad("Only a finance controller can change cost centres", 403);
  const { id } = await params;
  if (!isUuid(id)) return bad("Not found", 404);
  const { data: before } = await admin.from("fin_cost_centres").select("code, name, active").eq("tenant_id", tenantId).eq("id", id).maybeSingle();
  if (!before) return bad("Not found", 404);
  const parsed = cleanCostCentre({ ...before, ...(await readJson(req)) });
  if (!parsed.ok) return bad(parsed.error, 422);
  const { error } = await admin.from("fin_cost_centres").update({ ...parsed.value, updated_at: new Date().toISOString() }).eq("tenant_id", tenantId).eq("id", id);
  if (error) return dbFailure(error, "A cost centre with this code exists");
  await logChange(admin, { tenantId, objectType: "fin_cost_centres", objectId: id, objectLabel: parsed.value.code, action: "update", actorId: userId, actorEmail: email, changes: diffForLog("fin_cost_centres", before as Record<string, unknown>, parsed.value) });
  return NextResponse.json({ ok: true });
}

export async function DELETE(_req: NextRequest, { params }: P) {
  const ctx = await financeGuard("ledger", "fin_cost_centres");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, userId, email, controller } = ctx;
  if (!controller) return bad("Only a finance controller can delete cost centres", 403);
  const { id } = await params;
  if (!isUuid(id)) return bad("Not found", 404);
  const { data: before } = await admin.from("fin_cost_centres").select("code").eq("tenant_id", tenantId).eq("id", id).maybeSingle();
  if (!before) return bad("Not found", 404);
  const { error } = await admin.from("fin_cost_centres").delete().eq("tenant_id", tenantId).eq("id", id);
  if (error) return dbFailure(error);
  await logChange(admin, { tenantId, objectType: "fin_cost_centres", objectId: id, objectLabel: before.code, action: "delete", actorId: userId, actorEmail: email });
  return NextResponse.json({ ok: true });
}
