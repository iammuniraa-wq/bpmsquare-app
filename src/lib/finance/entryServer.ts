import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isUuid } from "./server";

/** One entry with its lines (account code and name, party name) and its tax lines. */
export async function loadEntry(admin: SupabaseClient, tenantId: string, id: string) {
  if (!isUuid(id)) return null;
  const { data: entry } = await admin.from("fin_entries").select("*").eq("tenant_id", tenantId).eq("id", id).maybeSingle();
  if (!entry) return null;
  const [lines, tax] = await Promise.all([
    admin.from("fin_entry_lines").select("id, line_no, account_id, debit, credit, amount_cur, description, cost_centre_id, project_id, party_type, party_id").eq("tenant_id", tenantId).eq("entry_id", id).order("line_no"),
    admin.from("fin_tax_lines").select("direction, category, rate, treatment, taxable_base, vat_base, doc_ref").eq("tenant_id", tenantId).eq("entry_id", id),
  ]);
  const rows = (lines.data ?? []) as { id: string; line_no: number; account_id: string; debit: number; credit: number; amount_cur: number | null; description: string | null; cost_centre_id: string | null; project_id: string | null; party_type: string | null; party_id: string | null }[];
  const names = async (table: string, ids: string[], cols = "id, name") => {
    if (!ids.length) return new Map<string, Record<string, string>>();
    const { data } = await admin.from(table).select(cols).eq("tenant_id", tenantId).in("id", [...new Set(ids)]);
    return new Map(((data ?? []) as unknown as Record<string, string>[]).map((r) => [r.id, r]));
  };
  const [accs, custs, sups, ccs] = await Promise.all([
    names("fin_accounts", rows.map((r) => r.account_id), "id, code, name"),
    names("accounts", rows.filter((r) => r.party_type === "account").map((r) => r.party_id!)),
    names("suppliers", rows.filter((r) => r.party_type === "supplier").map((r) => r.party_id!)),
    names("fin_cost_centres", rows.map((r) => r.cost_centre_id).filter((x): x is string => !!x), "id, code"),
  ]);
  const e = entry as { reverses_id: string | null; reversed_by_id: string | null };
  const refs = await names("fin_entries", [e.reverses_id, e.reversed_by_id].filter((x): x is string => !!x), "id, ref");
  return {
    entry,
    reverses_ref: e.reverses_id ? refs.get(e.reverses_id)?.ref ?? null : null,
    reversed_by_ref: e.reversed_by_id ? refs.get(e.reversed_by_id)?.ref ?? null : null,
    lines: rows.map((r) => ({
      ...r, account_code: accs.get(r.account_id)?.code ?? "", account_name: accs.get(r.account_id)?.name ?? "",
      party_name: r.party_id ? (r.party_type === "account" ? custs : sups).get(r.party_id)?.name ?? null : null,
      cost_centre_code: r.cost_centre_id ? ccs.get(r.cost_centre_id)?.code ?? null : null,
    })),
    tax: tax.data ?? [],
  };
}
