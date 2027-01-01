import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cleanJournalLines, journalTotals, type JournalLineInput } from "./journals";
import { decimalsOf } from "./money";
import { isDate, isUuid } from "./server";
import type { FinBooks } from "./types";

export type JournalHeader = { type_id: string | null; journal_date: string; description: string | null; entity_id: string | null; auto_reverse_date: string | null; custom_data?: Record<string, unknown> };

export async function loadJournal(admin: SupabaseClient, tenantId: string, id: string) {
  if (!isUuid(id)) return null;
  const { data } = await admin.from("fin_journals").select("*").eq("tenant_id", tenantId).eq("id", id).maybeSingle();
  if (!data) return null;
  const { data: lines } = await admin.from("fin_journal_lines").select("line_no, account_id, debit, credit, description, cost_centre_id, project_id, party_type, party_id, due_date").eq("tenant_id", tenantId).eq("journal_id", id).order("line_no");
  return { ...(data as Record<string, unknown> & { id: string; ref: string; status: string; created_by: string | null; entry_id: string | null; journal_date: string; type_id: string | null; description: string | null; entity_id: string | null; currency: string | null; custom_data: Record<string, unknown> | null }), lines: (lines ?? []) as JournalLineInput[] };
}

/** Header and lines as typed; every foreign id is checked against this workspace before it is saved. */
export async function cleanJournal(admin: SupabaseClient, tenantId: string, books: FinBooks, b: Record<string, unknown>, entities: { id: string }[]):
  Promise<{ ok: true; header: JournalHeader; lines: JournalLineInput[] } | { ok: false; error: string; status?: number }> {
  if (!isDate(b.journal_date)) return { ok: false, error: "Choose the journal date" };
  const decimals = decimalsOf(books.base_currency);
  const parsed = cleanJournalLines(b.lines, decimals);
  if (!parsed.ok) return parsed;
  let type_id: string | null = null;
  if (b.type_id) {
    const { data } = await admin.from("fin_document_types").select("id").eq("tenant_id", tenantId).eq("id", String(b.type_id)).eq("object", "journal").maybeSingle();
    if (!data) return { ok: false, error: "Journal type not found", status: 404 };
    type_id = (data as { id: string }).id;
  } else {
    const { data } = await admin.from("fin_document_types").select("id").eq("tenant_id", tenantId).eq("object", "journal").eq("kind", "general").eq("is_default", true).maybeSingle();
    type_id = (data as { id: string } | null)?.id ?? null;
  }
  const entity_id = b.entity_id ? String(b.entity_id) : null;
  if (entity_id && !entities.some((e) => e.id === entity_id)) return { ok: false, error: "Legal entity not found", status: 404 };
  const ids = (k: keyof JournalLineInput) => [...new Set(parsed.lines.map((l) => l[k]).filter((x): x is string => typeof x === "string"))];
  const checks: [string, string[], string][] = [
    ["fin_accounts", ids("account_id"), "Account"], ["fin_cost_centres", ids("cost_centre_id"), "Cost centre"], ["contract_projects", ids("project_id"), "Project"],
    ["accounts", parsed.lines.filter((l) => l.party_type === "account").map((l) => l.party_id!), "Customer"],
    ["suppliers", parsed.lines.filter((l) => l.party_type === "supplier").map((l) => l.party_id!), "Supplier"],
  ];
  for (const [table, list, label] of checks) {
    if (!list.length) continue;
    const { data } = await admin.from(table).select("id").eq("tenant_id", tenantId).in("id", [...new Set(list)]);
    if ((data ?? []).length !== new Set(list).size) return { ok: false, error: `${label} not found`, status: 404 };
  }
  const custom = b.custom_data && typeof b.custom_data === "object" ? Object.fromEntries(Object.entries(b.custom_data as Record<string, unknown>).filter(([k]) => k.startsWith("cf_"))) : undefined;
  return {
    ok: true,
    header: {
      type_id, journal_date: b.journal_date as string, description: b.description ? String(b.description).slice(0, 300) : null, entity_id,
      auto_reverse_date: isDate(b.auto_reverse_date) && (b.auto_reverse_date as string) > (b.journal_date as string) ? (b.auto_reverse_date as string) : null,
      ...(custom ? { custom_data: custom } : {}),
    },
    lines: parsed.lines,
  };
}

export async function replaceLines(admin: SupabaseClient, tenantId: string, journalId: string, lines: JournalLineInput[]) {
  const del = await admin.from("fin_journal_lines").delete().eq("tenant_id", tenantId).eq("journal_id", journalId);
  if (del.error) return del.error;
  if (!lines.length) return null;
  const { error } = await admin.from("fin_journal_lines").insert(lines.map((l, i) => ({ ...l, line_no: i + 1, journal_id: journalId, tenant_id: tenantId })));
  return error;
}

export const balanced = (lines: JournalLineInput[], currency: string) => journalTotals(lines, decimalsOf(currency)).balanced;

export async function tenantEntities(admin: SupabaseClient, tenantId: string): Promise<{ id: string; name: string }[]> {
  const { data } = await admin.from("tenants").select("config").eq("id", tenantId).maybeSingle();
  const list = ((data as { config?: { entities?: { id: string; name: string }[] } } | null)?.config?.entities ?? []);
  return Array.isArray(list) ? list.filter((e) => e && typeof e.id === "string").map((e) => ({ id: e.id, name: e.name })) : [];
}
