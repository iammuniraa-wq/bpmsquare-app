import { NextResponse, type NextRequest } from "next/server";
import { logChange } from "@/lib/changeLog";
import { bad, booksBlock, dbFailure, emptyPending, financeGuard, readJson } from "@/lib/finance/server";
import { cleanAccount } from "@/lib/finance/accountInput";
import { isSchemaPending } from "@/lib/marketing/pending";

// Read by every finance area: a bill line picks its expense account and cost centre from here.
export async function GET() {
  const ctx = await financeGuard(["ledger", "receivables", "payables", "bank"], "fin_accounts");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId } = ctx;
  const { data, error } = await admin.from("fin_accounts").select("id, code, name, name_ar, type, subtype, control, parent_id, is_heading, active").eq("tenant_id", tenantId).order("code");
  if (error) return isSchemaPending(error) ? emptyPending() : dbFailure(error);
  return NextResponse.json({ rows: data ?? [] });
}

export async function POST(req: NextRequest) {
  const ctx = await financeGuard("ledger", "fin_accounts");
  if (ctx instanceof NextResponse) return ctx;
  const blocked = booksBlock(ctx);
  if (blocked) return blocked;
  const { admin, tenantId, userId, email, controller } = ctx;
  if (!controller) return bad("Only a finance controller can add accounts", 403);
  const parsed = await cleanAccount(admin, tenantId, await readJson(req), null);
  if (!parsed.ok) return bad(parsed.error, 422);
  const { data, error } = await admin.from("fin_accounts").insert({ ...parsed.value, tenant_id: tenantId }).select("id, code, name").single();
  if (error) return dbFailure(error, "An account with this code exists");
  await logChange(admin, { tenantId, objectType: "fin_accounts", objectId: data.id, objectLabel: `${data.code} ${data.name}`, action: "create", actorId: userId, actorEmail: email });
  return NextResponse.json({ row: data }, { status: 201 });
}
