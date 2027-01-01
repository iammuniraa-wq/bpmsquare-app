import { NextResponse, type NextRequest } from "next/server";
import { diffForLog, logChange } from "@/lib/changeLog";
import { bad, dbFailure, financeGuard, isUuid, readJson } from "@/lib/finance/server";
import { cleanBankAccount } from "@/lib/finance/bankAccounts";

// PATCH name, bank name, IBAN, active, default (admin). The ledger account and currency are fixed once created.
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await financeGuard("settings", "fin_bank_accounts");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId, userId, email, books } = ctx;
  const { id } = await params;
  if (!isUuid(id)) return bad("Not found", 404);
  const { data: before } = await admin.from("fin_bank_accounts").select("*").eq("tenant_id", tenantId).eq("id", id).maybeSingle();
  if (!before) return bad("Not found", 404);
  const parsed = await cleanBankAccount(admin, tenantId, await readJson(req), books?.base_currency ?? "", before as never);
  if (!parsed.ok) return bad(parsed.error, parsed.status);
  const { account_id: _a, currency: _c, ...patch } = parsed.value;
  if (patch.is_default) await admin.from("fin_bank_accounts").update({ is_default: false }).eq("tenant_id", tenantId).eq("is_default", true).neq("id", id);
  const { error } = await admin.from("fin_bank_accounts").update({ ...patch, updated_at: new Date().toISOString() }).eq("tenant_id", tenantId).eq("id", id);
  if (error) return dbFailure(error);
  const changes = diffForLog("fin_bank_accounts", before as Record<string, unknown>, patch);
  if (changes.length) await logChange(admin, { tenantId, objectType: "fin_bank_accounts", objectId: id, objectLabel: patch.name, action: "update", actorId: userId, actorEmail: email, changes });
  return NextResponse.json({ ok: true });
}
