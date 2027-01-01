import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ROUTES } from "@/lib/constants";
import type { FinBooks } from "./types";
import { decimalsOf, money, roundTo } from "./money";

export type Figure = { key: string; label: string; value: string; sub?: string; href: string; bad?: boolean };
export type Attention = { key: string; label: string; count: number; href: string };

/** The four figures and the "needs attention" counts of the Overview (design 14.3). Later slices add their own. */
export async function overviewFacts(admin: SupabaseClient, tenantId: string, books: FinBooks): Promise<{ figures: Figure[]; attention: Attention[] }> {
  const count = (table: string) => admin.from(table).select("id", { count: "exact", head: true }).eq("tenant_id", tenantId);
  const today = new Date().toISOString().slice(0, 10);
  const [toApprove, drafts, entries, failed, ar] = await Promise.all([
    count("fin_journals").eq("status", "submitted"),
    count("fin_journals").eq("status", "draft"),
    count("fin_entries"),
    count("fin_queue").eq("status", "failed"),
    // Receivables (0321): a database without it answers with an error and the figure is left out.
    admin.from("fin_open_items").select("open_amount, due_date").eq("tenant_id", tenantId).eq("control", "ar").eq("status", "open").limit(10000),
  ]);
  const d = decimalsOf(books.base_currency);
  const arRows = (ar.data ?? []) as { open_amount: number; due_date: string }[];
  const owed = roundTo(arRows.reduce((s, r) => s + Number(r.open_amount), 0), d);
  const overdue = roundTo(arRows.filter((r) => Number(r.open_amount) > 0 && r.due_date < today).reduce((s, r) => s + Number(r.open_amount), 0), d);
  const figures: Figure[] = [
    ...(ar.error ? [] : [{ key: "ar", label: "Customers owe", value: money(owed, books.base_currency), sub: overdue > 0 ? `${money(overdue, books.base_currency)} overdue` : undefined, bad: overdue > 0, href: ROUTES.financeReceivables }]),
    { key: "entries", label: "Posted entries", value: String(entries.count ?? 0), href: `${ROUTES.financeLedger}?tab=entries` },
    { key: "drafts", label: "Draft journals", value: String(drafts.count ?? 0), href: `${ROUTES.financeLedger}?tab=journals` },
    { key: "currency", label: "Currency of the books", value: books.base_currency, href: "/settings/finance" },
  ];
  const attention: Attention[] = [];
  if ((toApprove.count ?? 0) > 0) attention.push({ key: "approve", label: "Journals to approve", count: toApprove.count ?? 0, href: `${ROUTES.financeLedger}?tab=journals` });
  if ((failed.count ?? 0) > 0) attention.push({ key: "queue", label: "Documents not posted", count: failed.count ?? 0, href: ROUTES.finance });
  return { figures, attention };
}
