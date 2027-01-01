import type { SupabaseClient } from "@supabase/supabase-js";
import { isAccountRole } from "./roles";
import { cleanMatch } from "./post/rules";
import { DEFAULT_RULES } from "./post/defaultRules";

/** The events and amount keys a rule may name: exactly the ones the default rules use (design 6.2). */
export const RULE_VOCABULARY: Record<string, string[]> = DEFAULT_RULES.reduce((acc, r) => {
  (acc[r.event] ??= []).includes(r.amount_key) || acc[r.event].push(r.amount_key);
  return acc;
}, {} as Record<string, string[]>);

export type RuleValue = { event: string; amount_key: string; side: "debit" | "credit"; role: string | null; account_id: string | null; match: Record<string, string>; seq: number; active: boolean; note: string | null };

export async function cleanRule(db: SupabaseClient, tenantId: string, b: Record<string, unknown>): Promise<{ ok: true; value: RuleValue } | { ok: false; error: string }> {
  const event = String(b.event ?? "");
  const amount_key = String(b.amount_key ?? "");
  if (!RULE_VOCABULARY[event]?.includes(amount_key)) return { ok: false, error: "Unknown event or amount" };
  if (b.side !== "debit" && b.side !== "credit") return { ok: false, error: "Choose debit or credit" };
  const role = b.role ? String(b.role) : null;
  if (role && !isAccountRole(role)) return { ok: false, error: "Unknown default account" };
  let account_id: string | null = null;
  if (b.account_id) {
    const { data } = await db.from("fin_accounts").select("id").eq("tenant_id", tenantId).eq("id", String(b.account_id)).maybeSingle();
    if (!data) return { ok: false, error: "Account not found" };
    account_id = (data as { id: string }).id;
  }
  if (!role && !account_id) return { ok: false, error: "Choose an account or a default account" };
  const match = cleanMatch(b.match);
  if (!match) return { ok: false, error: "A condition is not allowed" };
  return { ok: true, value: { event, amount_key, side: b.side, role, account_id, match, seq: Math.max(0, Math.floor(Number(b.seq) || 0)), active: b.active !== false, note: b.note ? String(b.note).slice(0, 200) : null } };
}
