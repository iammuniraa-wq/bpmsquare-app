import { NextResponse, type NextRequest } from "next/server";
import { logChange } from "@/lib/changeLog";
import { bad, booksBlock, dbFailure, emptyPending, financeGuard, paging, readJson } from "@/lib/finance/server";
import { cleanRate } from "@/lib/finance/fx";
import { isSchemaPending } from "@/lib/marketing/pending";

// GET ?currency&page -- exchange rates, newest first. POST { currency, rate_date, rate } -- a controller adds one; the same
// currency and date replaces the earlier rate.
export async function GET(req: NextRequest) {
  const ctx = await financeGuard(["ledger", "receivables", "payables", "bank"], "fin_exchange_rates");
  if (ctx instanceof NextResponse) return ctx;
  const u = new URL(req.url);
  const { from, to, page, size } = paging(u, 50);
  let q = ctx.admin.from("fin_exchange_rates").select("id, currency, rate_date, rate", { count: "exact" }).eq("tenant_id", ctx.tenantId);
  const cur = u.searchParams.get("currency");
  if (cur && /^[A-Z]{3}$/.test(cur)) q = q.eq("currency", cur);
  const { data, error, count } = await q.order("rate_date", { ascending: false }).order("currency").range(from, to);
  if (error) return isSchemaPending(error) ? emptyPending() : dbFailure(error);
  return NextResponse.json({ rows: data ?? [], total: count ?? 0, page, size, base: ctx.books?.base_currency ?? null, controller: ctx.controller });
}

export async function POST(req: NextRequest) {
  const ctx = await financeGuard("ledger", "fin_exchange_rates");
  if (ctx instanceof NextResponse) return ctx;
  const blocked = booksBlock(ctx);
  if (blocked) return blocked;
  if (!ctx.controller) return bad("Only a finance controller can change rates", 403);
  const parsed = cleanRate(await readJson(req), ctx.books!.base_currency);
  if (!parsed.ok) return bad(parsed.error, 422);
  const { data, error } = await ctx.admin.from("fin_exchange_rates")
    .upsert({ ...parsed.value, tenant_id: ctx.tenantId, created_by: ctx.userId }, { onConflict: "tenant_id,currency,rate_date" }).select("id").single();
  if (error) return dbFailure(error);
  const id = (data as { id: string }).id;
  await logChange(ctx.admin, { tenantId: ctx.tenantId, objectType: "fin_exchange_rates", objectId: id, objectLabel: `${parsed.value.currency} ${parsed.value.rate_date}`, action: "create", actorId: ctx.userId, actorEmail: ctx.email, changes: [{ field: "rate", from: null, to: parsed.value.rate }] });
  return NextResponse.json({ id });
}
