import { NextResponse } from "next/server";
import { logChange } from "@/lib/changeLog";
import { bad, booksBlock, dbFailure, financeGuard } from "@/lib/finance/server";

// POST adds the next fiscal year and its twelve periods.
export async function POST() {
  const ctx = await financeGuard("ledger", "fin_periods");
  if (ctx instanceof NextResponse) return ctx;
  const blocked = booksBlock(ctx);
  if (blocked) return blocked;
  const { admin, tenantId, userId, email, controller } = ctx;
  if (!controller) return bad("Only a finance controller can add a year", 403);
  const { data, error } = await admin.rpc("fin_new_year", { p_tenant: tenantId, p_user: userId });
  if (error) return dbFailure(error);
  await logChange(admin, { tenantId, objectType: "fin_periods", objectId: String(data), objectLabel: "New fiscal year", action: "create", actorId: userId, actorEmail: email });
  return NextResponse.json({ id: data }, { status: 201 });
}
