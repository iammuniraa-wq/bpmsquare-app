import { NextResponse, type NextRequest } from "next/server";
import { logChange } from "@/lib/changeLog";
import { bad, booksBlock, financeGuard, isUuid, readJson } from "@/lib/finance/server";
import { parseFnError } from "@/lib/finance/errors";

// POST match { entry_line_ids } | unmatch | ignore | restore on one statement line. The SQL functions check that the line is
// this tenant's, that every book line is on the bank account's ledger account and not matched, and that the sums agree.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string; action: string }> }) {
  const ctx = await financeGuard("bank", "fin_bank_accounts");
  if (ctx instanceof NextResponse) return ctx;
  const blocked = booksBlock(ctx);
  if (blocked) return blocked;
  const { id, action } = await params;
  if (!isUuid(id)) return bad("Not found", 404);
  const { admin, tenantId, userId, email } = ctx;
  const { data: line } = await admin.from("fin_bank_statement_lines").select("bank_account_id, line_date, amount").eq("tenant_id", tenantId).eq("id", id).maybeSingle();
  if (!line) return bad("Not found", 404);
  const l = line as { bank_account_id: string; line_date: string; amount: number };
  let error: { message?: string } | null = null;
  if (action === "match") {
    const b = await readJson(req);
    const ids = Array.isArray(b.entry_line_ids) ? b.entry_line_ids.filter(isUuid).slice(0, 50) : [];
    if (!ids.length) return bad("Choose a book line", 422);
    ({ error } = await admin.rpc("fin_bank_match", { p_tenant: tenantId, p_line_id: id, p_entry_line_ids: ids, p_user: userId }));
  } else if (action === "unmatch" || action === "ignore" || action === "restore") {
    ({ error } = await admin.rpc("fin_bank_set", { p_tenant: tenantId, p_line_id: id, p_action: action }));
  } else return bad("Not found", 404);
  if (error) {
    const fn = parseFnError(error);
    if (!fn) console.error("[finance] bank line", error.message);
    return bad(fn?.message ?? "Could not change the line", fn?.status ?? 500);
  }
  await logChange(admin, { tenantId, objectType: "fin_bank_accounts", objectId: l.bank_account_id, objectLabel: `Statement line ${l.line_date} ${l.amount}`, action: "update", actorId: userId, actorEmail: email, changes: [{ field: "reconciliation", from: null, to: action }] });
  return NextResponse.json({ ok: true });
}
