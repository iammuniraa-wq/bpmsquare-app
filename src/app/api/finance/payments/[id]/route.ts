import { NextResponse, type NextRequest } from "next/server";
import { logChange } from "@/lib/changeLog";
import { bad, customOnly, dbFailure, financeGuard, isUuid, paymentArea, readJson } from "@/lib/finance/server";
import { loadPayment } from "@/lib/finance/paymentServer";

// GET one receipt with its allocations; PATCH custom fields only (a posted payment is reversed, never edited).
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await financeGuard(["receivables", "payables"], "fin_payments");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId } = ctx;
  const { id } = await params;
  if (!isUuid(id)) return bad("Not found", 404);
  const { data, error } = await loadPayment(admin, tenantId, id);
  if (error) return dbFailure(error);
  if (!data || !ctx.areas.includes(paymentArea(data.payment.direction))) return bad("Not found", 404);
  return NextResponse.json(data);
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await financeGuard(["receivables", "payables"], "fin_payments");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, userId, email } = ctx;
  const { id } = await params;
  const custom = customOnly(await readJson(req));
  if (!custom) return bad("Only custom fields can change on a posted payment", 409);
  if (!isUuid(id)) return bad("Not found", 404);
  const { data: before } = await admin.from("fin_payments").select("ref, custom_data, direction").eq("tenant_id", tenantId).eq("id", id).maybeSingle();
  if (!before || !ctx.areas.includes(paymentArea((before as { direction: string }).direction))) return bad("Not found", 404);
  const next = { ...((before as { custom_data: Record<string, unknown> | null }).custom_data ?? {}), ...custom };
  const { error } = await admin.from("fin_payments").update({ custom_data: next, updated_at: new Date().toISOString() }).eq("tenant_id", tenantId).eq("id", id);
  if (error) return dbFailure(error);
  await logChange(admin, { tenantId, objectType: "fin_payments", objectId: id, objectLabel: (before as { ref: string }).ref, action: "update", actorId: userId, actorEmail: email, changes: Object.keys(custom).map((k) => ({ field: k, from: null, to: custom[k] })) });
  return NextResponse.json({ ok: true });
}
