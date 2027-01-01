import { NextResponse, type NextRequest } from "next/server";
import { logChange } from "@/lib/changeLog";
import { bad, booksBlock, dbFailure, emptyPending, financeGuard, readJson } from "@/lib/finance/server";
import { isSchemaPending } from "@/lib/marketing/pending";
import { cleanCostCentre } from "@/lib/finance/costCentres";

// Read by every finance area: a bill line picks its expense account and cost centre from here.
export async function GET() {
  const ctx = await financeGuard(["ledger", "receivables", "payables", "bank"], "fin_cost_centres");
  if (ctx instanceof NextResponse) return ctx;
  const { data, error } = await ctx.admin.from("fin_cost_centres").select("id, code, name, active").eq("tenant_id", ctx.tenantId).order("code");
  if (error) return isSchemaPending(error) ? emptyPending() : dbFailure(error);
  return NextResponse.json({ rows: data ?? [] });
}

export async function POST(req: NextRequest) {
  const ctx = await financeGuard("ledger", "fin_cost_centres");
  if (ctx instanceof NextResponse) return ctx;
  const blocked = booksBlock(ctx);
  if (blocked) return blocked;
  const { admin, tenantId, userId, email, controller } = ctx;
  if (!controller) return bad("Only a finance controller can add cost centres", 403);
  const parsed = cleanCostCentre(await readJson(req));
  if (!parsed.ok) return bad(parsed.error, 422);
  const { data, error } = await admin.from("fin_cost_centres").insert({ ...parsed.value, tenant_id: tenantId }).select("id").single();
  if (error) return dbFailure(error, "A cost centre with this code exists");
  await logChange(admin, { tenantId, objectType: "fin_cost_centres", objectId: data.id, objectLabel: parsed.value.code, action: "create", actorId: userId, actorEmail: email });
  return NextResponse.json({ id: data.id }, { status: 201 });
}
