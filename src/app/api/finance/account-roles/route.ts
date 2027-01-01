import { NextResponse, type NextRequest } from "next/server";
import { logChange } from "@/lib/changeLog";
import { bad, booksBlock, dbFailure, emptyPending, financeGuard, ownsRow, readJson } from "@/lib/finance/server";
import { ACCOUNT_ROLES, ROLE_LABEL, isAccountRole } from "@/lib/finance/roles";
import { isSchemaPending } from "@/lib/marketing/pending";

export async function GET() {
  const ctx = await financeGuard("ledger");
  if (ctx instanceof NextResponse) return ctx;
  const { admin, tenantId } = ctx;
  const { data, error } = await admin.from("fin_account_roles").select("role, account_id").eq("tenant_id", tenantId);
  if (error) return isSchemaPending(error) ? emptyPending() : dbFailure(error);
  const map = new Map(((data ?? []) as { role: string; account_id: string }[]).map((r) => [r.role, r.account_id]));
  return NextResponse.json({ rows: ACCOUNT_ROLES.map((role) => ({ role, label: ROLE_LABEL[role], account_id: map.get(role) ?? null })) });
}

// PUT { role, account_id } -- one row at a time, saved where it is changed.
export async function PUT(req: NextRequest) {
  const ctx = await financeGuard("settings");
  if (ctx instanceof NextResponse) return ctx;
  const blocked = booksBlock(ctx);
  if (blocked) return blocked;
  const { admin, tenantId, userId, email } = ctx;
  const b = await readJson(req);
  if (!isAccountRole(b.role)) return bad("Unknown role", 422);
  if (!(await ownsRow(admin, tenantId, "fin_accounts", b.account_id))) return bad("Account not found", 404);
  const { data: before } = await admin.from("fin_account_roles").select("account_id").eq("tenant_id", tenantId).eq("role", b.role).maybeSingle();
  const { error } = await admin.from("fin_account_roles").upsert({ tenant_id: tenantId, role: b.role, account_id: b.account_id as string, updated_at: new Date().toISOString() }, { onConflict: "tenant_id,role" });
  if (error) return dbFailure(error);
  await logChange(admin, { tenantId, objectType: "finance_settings", objectId: tenantId, objectLabel: `Default account: ${ROLE_LABEL[b.role]}`, action: "update", actorId: userId, actorEmail: email, changes: [{ field: b.role, from: (before as { account_id?: string } | null)?.account_id ?? null, to: b.account_id }] });
  return NextResponse.json({ ok: true });
}
