import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Ruleset } from "../engine";
import type { PostingRule } from "../rules";

/** The workspace's posting rules and default accounts, read with the service role for this tenant only. */
export async function loadRuleset(admin: SupabaseClient, tenantId: string): Promise<Ruleset> {
  const [{ data: rules }, { data: roles }] = await Promise.all([
    admin.from("fin_posting_rules").select("id, event, amount_key, side, role, account_id, match, seq, active").eq("tenant_id", tenantId),
    admin.from("fin_account_roles").select("role, account_id").eq("tenant_id", tenantId),
  ]);
  return {
    rules: ((rules ?? []) as PostingRule[]).map((r) => ({ ...r, match: r.match ?? {} })),
    roles: Object.fromEntries(((roles ?? []) as { role: string; account_id: string }[]).map((r) => [r.role, r.account_id])),
  };
}
