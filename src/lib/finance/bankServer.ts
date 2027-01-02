import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { roundTo } from "./money";
import { suggest, type BookLine } from "./bank/suggest";
import { statementBalance as balanceFrom, type BalancedLine, type UnbalancedLine } from "./bank/balance";
import type { ImportMap, StatementLine } from "./bank/parse";

// Bank reconciliation reads (design 10): statement lines and the book lines of the bank account's ledger account, for this
// tenant only. Matching never changes the ledger: it lives in fin_bank_matches.

export type BankAcc = { id: string; name: string; account_id: string; currency: string; import_map: ImportMap | null };
export type StatementRow = { id: string; line_date: string; description: string | null; reference: string | null; amount: number; balance: number | null; status: string };

export async function loadBankAccount(admin: SupabaseClient, tenantId: string, id: string): Promise<BankAcc | null> {
  const { data } = await admin.from("fin_bank_accounts").select("id, name, account_id, currency, import_map").eq("tenant_id", tenantId).eq("id", id).maybeSingle();
  return (data as BankAcc | null) ?? null;
}

/** Book lines on the bank's ledger account not matched yet (newest 1000), with their entry refs. */
export async function unmatchedBookLines(admin: SupabaseClient, tenantId: string, ledgerAccountId: string): Promise<BookLine[]> {
  const { data: lines } = await admin.from("fin_entry_lines").select("id, entry_id, entry_date, debit, credit, description")
    .eq("tenant_id", tenantId).eq("account_id", ledgerAccountId).order("entry_date", { ascending: false }).limit(1000);
  const rows = (lines ?? []) as { id: string; entry_id: string; entry_date: string; debit: number; credit: number; description: string | null }[];
  if (!rows.length) return [];
  const [{ data: matched }, { data: entries }] = await Promise.all([
    admin.from("fin_bank_matches").select("entry_line_id").eq("tenant_id", tenantId).in("entry_line_id", rows.map((r) => r.id)),
    admin.from("fin_entries").select("id, ref, source_ref").eq("tenant_id", tenantId).in("id", [...new Set(rows.map((r) => r.entry_id))]),
  ]);
  const done = new Set(((matched ?? []) as { entry_line_id: string }[]).map((m) => m.entry_line_id));
  const ent = new Map(((entries ?? []) as { id: string; ref: string; source_ref: string | null }[]).map((e) => [e.id, e]));
  return rows.filter((r) => !done.has(r.id)).map((r) => ({
    id: r.id, entry_date: r.entry_date, amount: roundTo(Number(r.debit) - Number(r.credit), 3),
    ref: ent.get(r.entry_id)?.ref ?? null, source_ref: ent.get(r.entry_id)?.source_ref ?? null, description: r.description,
  }));
}

/** Everything the Reconcile screen shows for one bank account. */
export async function reconcileView(admin: SupabaseClient, tenantId: string, acc: BankAcc, status: string) {
  const [{ data: st }, book, { data: stmts }, { data: tb }] = await Promise.all([
    admin.from("fin_bank_statement_lines").select("id, line_date, description, reference, amount, balance, status")
      .eq("tenant_id", tenantId).eq("bank_account_id", acc.id).eq("status", status).order("line_date").limit(500),
    unmatchedBookLines(admin, tenantId, acc.account_id),
    admin.from("fin_bank_statements").select("id, file_name, from_date, to_date, closing_balance, lines_added, lines_skipped, created_at")
      .eq("tenant_id", tenantId).eq("bank_account_id", acc.id).order("created_at", { ascending: false }).limit(20),
    admin.rpc("fin_trial_balance", { p_tenant: tenantId, p_from: "1900-01-01", p_to: "9999-12-31", p_cost_centre: null, p_project: null, p_entity: null }),
  ]);
  const lines = (st ?? []) as StatementRow[];
  const { data: last } = await admin.from("fin_bank_statement_lines").select("line_date, created_at, balance").eq("tenant_id", tenantId).eq("bank_account_id", acc.id)
    .not("balance", "is", null).order("line_date", { ascending: false }).order("created_at", { ascending: false }).limit(1).maybeSingle();
  // Lines from a file without a running-balance column still move the bank balance: add those after the last known balance.
  const lastBal = last as BalancedLine | null;
  const { data: later } = lastBal
    ? await admin.from("fin_bank_statement_lines").select("line_date, created_at, amount").eq("tenant_id", tenantId).eq("bank_account_id", acc.id)
      .is("balance", null).gte("line_date", lastBal.line_date).limit(10000)
    : { data: [] };
  const { count: openCount } = await admin.from("fin_bank_statement_lines").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId).eq("bank_account_id", acc.id).eq("status", "open");
  const bookBalance = Number(((tb ?? []) as { account_id: string; closing: number }[]).find((r) => r.account_id === acc.account_id)?.closing ?? 0);
  const statementBalance = balanceFrom(lastBal, (later ?? []) as UnbalancedLine[]);
  return {
    account: { id: acc.id, name: acc.name, currency: acc.currency, import_map: acc.import_map },
    lines: lines.map((l) => ({ ...l, amount: Number(l.amount), suggestions: l.status === "open" ? suggest({ ...l, amount: Number(l.amount) }, book).map((b) => b.id) : [] })),
    book,
    statements: stmts ?? [],
    figures: {
      statementBalance: statementBalance === null ? null : Number(statementBalance), bookBalance: roundTo(bookBalance, 3),
      openStatement: openCount ?? 0, openBook: book.length,
      difference: statementBalance === null ? null : roundTo(Number(statementBalance) - bookBalance, 3),
    },
  };
}

/** Writes an imported statement and its lines; a line already imported (same fingerprint) is skipped. */
export async function saveStatement(admin: SupabaseClient, tenantId: string, acc: BankAcc, fileName: string | null, lines: StatementLine[], userId: string) {
  const dates = lines.map((l) => l.line_date).sort();
  const withBal = lines.filter((l) => l.balance != null);
  const { data: st, error } = await admin.from("fin_bank_statements").insert({
    tenant_id: tenantId, bank_account_id: acc.id, file_name: fileName?.slice(0, 200) ?? null, from_date: dates[0] ?? null, to_date: dates[dates.length - 1] ?? null,
    closing_balance: withBal.length ? withBal[withBal.length - 1].balance : null, imported_by: userId,
  }).select("id").single();
  if (error || !st) return { error: error ?? { message: "Could not save the statement" } };
  const id = (st as { id: string }).id;
  let added = 0;
  for (let i = 0; i < lines.length; i += 500) {
    const part = lines.slice(i, i + 500).map((l) => ({ ...l, tenant_id: tenantId, statement_id: id, bank_account_id: acc.id }));
    const { data, error: e } = await admin.from("fin_bank_statement_lines").upsert(part, { onConflict: "tenant_id,bank_account_id,fingerprint", ignoreDuplicates: true }).select("id");
    if (e) return { error: e };
    added += (data ?? []).length;
  }
  await admin.from("fin_bank_statements").update({ lines_added: added, lines_skipped: lines.length - added }).eq("tenant_id", tenantId).eq("id", id);
  return { id, added, skipped: lines.length - added };
}
