import { NextResponse, type NextRequest } from "next/server";
import { logChange } from "@/lib/changeLog";
import { bad, booksBlock, dbFailure, financeGuard, isUuid, readJson } from "@/lib/finance/server";
import { closeChecklist } from "@/lib/finance/closeChecklist";

// GET: the close checklist of one period.
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await financeGuard("ledger", "fin_periods");
  if (ctx instanceof NextResponse) return ctx;
  const blocked = booksBlock(ctx);
  if (blocked) return blocked;
  const { admin, tenantId } = ctx;
  const { id } = await params;
  if (!isUuid(id)) return bad("Not found", 404);
  const { data: period } = await admin.from("fin_periods").select("id, name, status, start_date, end_date").eq("tenant_id", tenantId).eq("id", id).maybeSingle();
  if (!period) return bad("Not found", 404);
  return NextResponse.json({ period, items: await closeChecklist(admin, tenantId, period) });
}

// PATCH { status }: open <-> closed <-> locked. Controllers only; only a workspace admin may unlock.
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await financeGuard("ledger", "fin_periods");
  if (ctx instanceof NextResponse) return ctx;
  const blocked = booksBlock(ctx);
  if (blocked) return blocked;
  const { admin, tenantId, userId, email, controller, role } = ctx;
  if (!controller) return bad("Only a finance controller can close or open a period", 403);
  const { id } = await params;
  if (!isUuid(id)) return bad("Not found", 404);
  const { data: before } = await admin.from("fin_periods").select("name, status").eq("tenant_id", tenantId).eq("id", id).maybeSingle();
  if (!before) return bad("Not found", 404);
  const status = (await readJson(req)).status;
  if (status !== "open" && status !== "closed" && status !== "locked") return bad("Unknown status", 422);
  if (before.status === "locked" && role !== "admin") return bad("Only a workspace admin can unlock a period", 403);
  const { error } = await admin.rpc("fin_set_period", { p_tenant: tenantId, p_period_id: id, p_status: status, p_user: userId });
  if (error) return dbFailure(error);
  await logChange(admin, { tenantId, objectType: "fin_periods", objectId: id, objectLabel: before.name, action: "update", actorId: userId, actorEmail: email, changes: [{ field: "status", from: before.status, to: status }] });
  return NextResponse.json({ ok: true });
}
