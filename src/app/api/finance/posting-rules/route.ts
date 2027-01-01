import { NextResponse, type NextRequest } from "next/server";
import { logChange } from "@/lib/changeLog";
import { bad, booksBlock, dbFailure, emptyPending, financeGuard, readJson } from "@/lib/finance/server";
import { cleanRule } from "@/lib/finance/ruleInput";
import { isSchemaPending } from "@/lib/marketing/pending";

export async function GET() {
  const ctx = await financeGuard("ledger");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId } = ctx;
  const { data, error } = await admin.from("fin_posting_rules").select("id, event, amount_key, side, role, account_id, match, seq, active, note").eq("tenant_id", tenantId).order("event").order("amount_key").order("seq");
  if (error) return isSchemaPending(error) ? emptyPending() : dbFailure(error);
  return NextResponse.json({ rows: data ?? [] });
}

export async function POST(req: NextRequest) {
  const ctx = await financeGuard("settings");
  if (ctx instanceof NextResponse) return ctx;
  const blocked = booksBlock(ctx);
  if (blocked) return blocked;
  const { admin, tenantId, userId, email } = ctx;
  const parsed = await cleanRule(admin, tenantId, await readJson(req));
  if (!parsed.ok) return bad(parsed.error, 422);
  const { data, error } = await admin.from("fin_posting_rules").insert({ ...parsed.value, tenant_id: tenantId }).select("id").single();
  if (error) return dbFailure(error);
  await logChange(admin, { tenantId, objectType: "fin_posting_rules", objectId: data.id, objectLabel: `${parsed.value.event} / ${parsed.value.amount_key}`, action: "create", actorId: userId, actorEmail: email });
  return NextResponse.json({ id: data.id }, { status: 201 });
}
