import { NextResponse, type NextRequest } from "next/server";
import { logChange } from "@/lib/changeLog";
import { bad, booksBlock, dbFailure, financeGuard, isUuid } from "@/lib/finance/server";

// DELETE -- a controller removes a rate. Nothing posted refers to a rate row: documents keep the rate they were posted at.
export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await financeGuard("ledger", "fin_exchange_rates");
  if (ctx instanceof NextResponse) return ctx;
  const blocked = booksBlock(ctx);
  if (blocked) return blocked;
  if (!ctx.controller) return bad("Only a finance controller can change rates", 403);
  const { id } = await params;
  if (!isUuid(id)) return bad("Not found", 404);
  const { data, error } = await ctx.admin.from("fin_exchange_rates").delete().eq("tenant_id", ctx.tenantId).eq("id", id).select("currency, rate_date, rate").maybeSingle();
  if (error) return dbFailure(error);
  if (!data) return bad("Not found", 404);
  const r = data as { currency: string; rate_date: string; rate: number };
  await logChange(ctx.admin, { tenantId: ctx.tenantId, objectType: "fin_exchange_rates", objectId: id, objectLabel: `${r.currency} ${r.rate_date}`, action: "delete", actorId: ctx.userId, actorEmail: ctx.email, changes: [{ field: "rate", from: r.rate, to: null }] });
  return NextResponse.json({ ok: true });
}
