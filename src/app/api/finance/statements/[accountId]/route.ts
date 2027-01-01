import { NextResponse, type NextRequest } from "next/server";
import { bad, booksBlock, financeGuard, isDate, isUuid, readJson } from "@/lib/finance/server";
import { statementSheet } from "@/lib/finance/documents";
import { emailSheet, sheetPdf } from "@/lib/finance/send";
import { decimalsOf } from "@/lib/finance/money";

export const runtime = "nodejs";
export const maxDuration = 60;

// GET ?from&to -- the customer's statement as a PDF. POST { from, to, email? } -- email it. Range defaults to this year to date.
function range(from: unknown, to: unknown) {
  const today = new Date().toISOString().slice(0, 10);
  return { from: isDate(from) ? from : `${today.slice(0, 4)}-01-01`, to: isDate(to) ? to : today };
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ accountId: string }> }) {
  const ctx = await financeGuard("receivables", "fin_open_items");
  if (ctx instanceof NextResponse) return ctx;
  const blocked = booksBlock(ctx);
  if (blocked) return blocked;
  const { accountId } = await params;
  if (!isUuid(accountId)) return bad("Not found", 404);
  const u = new URL(req.url);
  const r = range(u.searchParams.get("from"), u.searchParams.get("to"));
  const cur = ctx.books!.base_currency;
  const sheet = await statementSheet(ctx.admin, ctx.tenantId, accountId, r.from, r.to, cur, decimalsOf(cur));
  if (!sheet) return bad("Not found", 404);
  const { name: _n, ...rest } = sheet;
  return sheetPdf(ctx.admin, ctx.tenantId, { ...rest, ref: `${rest.ref} ${r.to}` });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ accountId: string }> }) {
  const ctx = await financeGuard("receivables", "fin_open_items");
  if (ctx instanceof NextResponse) return ctx;
  const blocked = booksBlock(ctx);
  if (blocked) return blocked;
  const { accountId } = await params;
  if (!isUuid(accountId)) return bad("Not found", 404);
  const b = await readJson(req);
  const r = range(b.from, b.to);
  const cur = ctx.books!.base_currency;
  const sheet = await statementSheet(ctx.admin, ctx.tenantId, accountId, r.from, r.to, cur, decimalsOf(cur));
  if (!sheet) return bad("Not found", 404);
  const { name, ...rest } = sheet;
  return emailSheet(ctx.admin, {
    tenantId: ctx.tenantId, userId: ctx.userId, email: ctx.email, accountId, typed: b.email, sheet: { ...rest, ref: `${rest.ref} ${r.to}` },
    subject: "Statement of account", text: `Please find attached your statement of account to ${r.to}.`, objectType: "accounts", objectId: accountId, objectLabel: name,
  });
}
