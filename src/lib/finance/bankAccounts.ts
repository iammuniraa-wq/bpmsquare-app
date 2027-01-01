import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isCurrencyCode } from "@/lib/currency";
import { isUuid } from "./server";

// Bank and cash accounts (design 3.4). Each one is its own ledger account (control "bank"), so its balance is that account's
// balance in the ledger. Set up with the books: "Main bank account" and "Cash on hand" from the template.

export type BankAccountRow = {
  id: string; name: string; kind: "bank" | "cash"; account_id: string; currency: string; bank_name: string | null; iban: string | null;
  active: boolean; is_default: boolean; account_code: string; account_name: string; balance: number;
};

export async function listBankAccounts(admin: SupabaseClient, tenantId: string): Promise<{ rows: BankAccountRow[]; error?: { code?: string; message?: string } }> {
  const { data, error } = await admin.from("fin_bank_accounts").select("id, name, kind, account_id, currency, bank_name, iban, active, is_default").eq("tenant_id", tenantId).order("is_default", { ascending: false }).order("name");
  if (error) return { rows: [], error };
  const rows = (data ?? []) as Omit<BankAccountRow, "account_code" | "account_name" | "balance">[];
  if (rows.length === 0) return { rows: [] };
  const today = new Date().toISOString().slice(0, 10);
  const [{ data: accs }, { data: tb }] = await Promise.all([
    admin.from("fin_accounts").select("id, code, name").eq("tenant_id", tenantId).in("id", rows.map((r) => r.account_id)),
    admin.rpc("fin_trial_balance", { p_tenant: tenantId, p_from: today, p_to: today, p_cost_centre: null, p_project: null, p_entity: null }),
  ]);
  const acc = new Map(((accs ?? []) as { id: string; code: string; name: string }[]).map((a) => [a.id, a]));
  const bal = new Map(((tb ?? []) as { account_id: string; closing: number }[]).map((t) => [t.account_id, Number(t.closing)]));
  return { rows: rows.map((r) => ({ ...r, account_code: acc.get(r.account_id)?.code ?? "", account_name: acc.get(r.account_id)?.name ?? "", balance: bal.get(r.account_id) ?? 0 })) };
}

type Clean = { name: string; kind: "bank" | "cash"; account_id: string; currency: string; bank_name: string | null; iban: string | null; active: boolean; is_default: boolean };

export async function cleanBankAccount(admin: SupabaseClient, tenantId: string, b: Record<string, unknown>, baseCurrency: string, before: Clean | null):
  Promise<{ ok: true; value: Clean } | { ok: false; error: string; status: number }> {
  const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  const name = "name" in b ? str(b.name, 80) : before?.name ?? "";
  if (!name) return { ok: false, error: "A name is needed", status: 422 };
  const kind = b.kind === "cash" ? "cash" : b.kind === "bank" ? "bank" : before?.kind ?? "bank";
  let accountId = before?.account_id ?? "";
  if (!before) {
    if (!isUuid(b.account_id)) return { ok: false, error: "Choose its ledger account", status: 422 };
    const { data: acc } = await admin.from("fin_accounts").select("id, control, active, is_heading").eq("tenant_id", tenantId).eq("id", b.account_id).maybeSingle();
    const a = acc as { control: string | null; active: boolean; is_heading: boolean } | null;
    if (!a) return { ok: false, error: "Ledger account not found", status: 404 };
    if (a.control !== "bank" || !a.active || a.is_heading) return { ok: false, error: "The ledger account must be an active bank or cash account", status: 422 };
    accountId = b.account_id;
  }
  const currency = before?.currency ?? (typeof b.currency === "string" && isCurrencyCode(b.currency) ? b.currency : baseCurrency);
  return {
    ok: true,
    value: {
      name, kind, account_id: accountId, currency,
      bank_name: "bank_name" in b ? str(b.bank_name, 120) || null : before?.bank_name ?? null,
      iban: "iban" in b ? str(b.iban, 40).replace(/\s+/g, "").toUpperCase() || null : before?.iban ?? null,
      active: typeof b.active === "boolean" ? b.active : before?.active ?? true,
      is_default: typeof b.is_default === "boolean" ? b.is_default : before?.is_default ?? false,
    },
  };
}

/** The two accounts the books start with, made once (set-up, and the Bank accounts list of books set up before 0321). */
export async function ensureDefaultBankAccounts(admin: SupabaseClient, tenantId: string, currency: string): Promise<void> {
  const { data: existing, error } = await admin.from("fin_bank_accounts").select("id").eq("tenant_id", tenantId).limit(1);
  if (error || (existing ?? []).length > 0) return;
  const { data: accs } = await admin.from("fin_accounts").select("id, code").eq("tenant_id", tenantId).eq("control", "bank").eq("active", true).in("code", ["1010", "1000"]);
  const by = new Map(((accs ?? []) as { id: string; code: string }[]).map((a) => [a.code, a.id]));
  const rows: { tenant_id: string; name: string; kind: string; account_id: string; currency: string; is_default: boolean }[] = [];
  const bank = by.get("1010");
  const cash = by.get("1000");
  if (bank) rows.push({ tenant_id: tenantId, name: "Main bank", kind: "bank", account_id: bank, currency, is_default: true });
  if (cash) rows.push({ tenant_id: tenantId, name: "Cash", kind: "cash", account_id: cash, currency, is_default: !bank });
  if (rows.length) await admin.from("fin_bank_accounts").insert(rows);
}
