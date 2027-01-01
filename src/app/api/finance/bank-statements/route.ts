import { NextResponse, type NextRequest } from "next/server";
import { logChange } from "@/lib/changeLog";
import { bad, booksBlock, dbFailure, financeGuard, isUuid, readJson } from "@/lib/finance/server";
import { parseDelimited } from "@/lib/import/parse";
import { parseStatement, type ImportMap } from "@/lib/finance/bank/parse";
import { loadBankAccount, reconcileView, saveStatement } from "@/lib/finance/bankServer";
import { isSchemaPending } from "@/lib/marketing/pending";

export const runtime = "nodejs";

// GET ?bank_account_id&status=open|matched|ignored -- the Reconcile screen for one bank account (statement lines with their
// suggestions, unmatched book lines, balances, recent imports). POST { bank_account_id, file_name, text, map, remember } --
// import a CSV statement; a line imported before is skipped; `remember` keeps the column map on the bank account.
const STATUSES = ["open", "matched", "ignored"];

export async function GET(req: NextRequest) {
  const ctx = await financeGuard("bank", "fin_bank_accounts");
  if (ctx instanceof NextResponse) return ctx;
  const u = new URL(req.url).searchParams;
  const { data: accs, error } = await ctx.admin.from("fin_bank_accounts").select("id, name, currency, is_default, active").eq("tenant_id", ctx.tenantId).eq("active", true).order("name");
  if (error) return isSchemaPending(error) ? NextResponse.json({ accounts: [], needsDatabaseUpdate: true }) : dbFailure(error);
  const accounts = (accs ?? []) as { id: string; name: string; currency: string; is_default: boolean }[];
  const wanted = u.get("bank_account_id");
  const pick = isUuid(wanted) ? accounts.find((a) => a.id === wanted) : accounts.find((a) => a.is_default) ?? accounts[0];
  if (!pick) return NextResponse.json({ accounts, view: null });
  const acc = await loadBankAccount(ctx.admin, ctx.tenantId, pick.id);
  if (!acc) return bad("Not found", 404);
  const status = STATUSES.includes(u.get("status") ?? "") ? u.get("status")! : "open";
  try {
    return NextResponse.json({ accounts, view: await reconcileView(ctx.admin, ctx.tenantId, acc, status) });
  } catch (e) {
    console.error("[finance] bank reconcile", e instanceof Error ? e.message : e);
    return NextResponse.json({ accounts, view: null, needsDatabaseUpdate: true, error: "Could not load the statement" });
  }
}

function readMap(v: unknown): ImportMap | null {
  if (!v || typeof v !== "object") return null;
  const m = v as Record<string, unknown>;
  const s = (k: string) => (typeof m[k] === "string" && (m[k] as string).trim() ? (m[k] as string).trim().slice(0, 80) : undefined);
  const date = s("date");
  if (!date) return null;
  const fmt = m.dateFormat === "mdy" || m.dateFormat === "ymd" ? m.dateFormat : "dmy";
  return { date, description: s("description"), reference: s("reference"), amount: s("amount"), debit: s("debit"), credit: s("credit"), balance: s("balance"), dateFormat: fmt };
}

export async function POST(req: NextRequest) {
  const ctx = await financeGuard("bank", "fin_bank_accounts");
  if (ctx instanceof NextResponse) return ctx;
  const blocked = booksBlock(ctx);
  if (blocked) return blocked;
  const { admin, tenantId, userId, email } = ctx;
  const b = await readJson(req);
  if (!isUuid(b.bank_account_id)) return bad("Choose the bank account", 422);
  const acc = await loadBankAccount(admin, tenantId, b.bank_account_id);
  if (!acc) return bad("Not found", 404);
  const map = readMap(b.map);
  if (!map) return bad("Choose the date column", 422);
  if (typeof b.text !== "string" || !b.text.trim()) return bad("The file is empty", 422);
  if (b.text.length > 5_000_000) return bad("The file is too large (5 MB at most)", 413);
  const rows = parseDelimited(b.text);
  const parsed = parseStatement(rows, map);
  if (parsed.lines.length === 0) return NextResponse.json({ added: 0, skipped: 0, errors: parsed.errors.slice(0, 50) }, { status: parsed.errors.length ? 422 : 200 });
  if (parsed.errors.length) return NextResponse.json({ error: `${parsed.errors.length} lines could not be read`, errors: parsed.errors.slice(0, 50) }, { status: 422 });
  const saved = await saveStatement(admin, tenantId, acc, typeof b.file_name === "string" ? b.file_name : null, parsed.lines, userId);
  if ("error" in saved && saved.error) return dbFailure(saved.error);
  if (b.remember === true) await admin.from("fin_bank_accounts").update({ import_map: map }).eq("tenant_id", tenantId).eq("id", acc.id);
  await logChange(admin, { tenantId, objectType: "fin_bank_accounts", objectId: acc.id, objectLabel: acc.name, action: "update", actorId: userId, actorEmail: email,
    changes: [{ field: "statement imported", from: null, to: `${"added" in saved ? saved.added : 0} lines` }] });
  return NextResponse.json({ id: "id" in saved ? saved.id : null, added: "added" in saved ? saved.added : 0, skipped: "skipped" in saved ? saved.skipped : 0, errors: [] });
}
