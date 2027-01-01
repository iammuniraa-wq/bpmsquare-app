import { NextResponse, type NextRequest } from "next/server";
import { logChange } from "@/lib/changeLog";
import { bad, booksBlock, dbFailure, emptyPending, financeGuard, readJson } from "@/lib/finance/server";
import { cleanBankAccount, ensureDefaultBankAccounts, listBankAccounts } from "@/lib/finance/bankAccounts";
import { isSchemaPending } from "@/lib/marketing/pending";

// GET -- bank and cash accounts with their ledger balance (anyone with receivables or bank access). POST -- add one (admin).
export async function GET() {
  const ctx = await financeGuard("receivables", "fin_bank_accounts");
  if (ctx instanceof NextResponse) return ctx;
  // Books set up before 0321 get their two starting accounts the first time the list is opened (idempotent).
  if (ctx.books?.owner === "bpmsquare") await ensureDefaultBankAccounts(ctx.admin, ctx.tenantId, ctx.books.base_currency);
  const { rows, error } = await listBankAccounts(ctx.admin, ctx.tenantId);
  if (error) return isSchemaPending(error) ? emptyPending() : dbFailure(error);
  return NextResponse.json({ rows });
}

export async function POST(req: NextRequest) {
  const ctx = await financeGuard("settings", "fin_bank_accounts");
  if (ctx instanceof NextResponse) return ctx;
  const blocked = booksBlock(ctx);
  if (blocked) return blocked;
  const { admin, tenantId, userId, email, books } = ctx;
  const parsed = await cleanBankAccount(admin, tenantId, await readJson(req), books!.base_currency, null);
  if (!parsed.ok) return bad(parsed.error, parsed.status);
  if (parsed.value.is_default) await admin.from("fin_bank_accounts").update({ is_default: false }).eq("tenant_id", tenantId).eq("is_default", true);
  const { data, error } = await admin.from("fin_bank_accounts").insert({ ...parsed.value, tenant_id: tenantId }).select("id, name").single();
  if (error) return dbFailure(error, "That ledger account already belongs to a bank account");
  await logChange(admin, { tenantId, objectType: "fin_bank_accounts", objectId: data.id, objectLabel: data.name, action: "create", actorId: userId, actorEmail: email });
  return NextResponse.json({ id: data.id }, { status: 201 });
}
