import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ROUTES } from "@/lib/constants";
import type { FinBooks } from "./types";
import { money } from "./money";
import { financeFacts } from "./facts";

export type Figure = { key: string; label: string; value: string; sub?: string; href: string; bad?: boolean };
export type Attention = { key: string; label: string; count: number; href: string };

/** The four figures and the "needs attention" counts of the Overview (design 14.3). Later slices add their own. */
export async function overviewFacts(admin: SupabaseClient, tenantId: string, books: FinBooks): Promise<{ figures: Figure[]; attention: Attention[] }> {
  const count = (table: string) => admin.from(table).select("id", { count: "exact", head: true }).eq("tenant_id", tenantId);
  const [toApprove, failed, facts] = await Promise.all([
    count("fin_journals").eq("status", "submitted"),
    count("fin_queue").eq("status", "failed"),
    financeFacts(admin, tenantId),
  ]);
  const cur = books.base_currency;
  const figures: Figure[] = facts ? [
    { key: "cash", label: "Cash and bank", value: money(facts.cash, cur), href: `${ROUTES.financeReports}?tab=balance-sheet` },
    { key: "ar", label: "Customers owe", value: money(facts.receivables, cur), sub: facts.receivablesOverdue > 0 ? `${money(facts.receivablesOverdue, cur)} overdue` : undefined, bad: facts.receivablesOverdue > 0, href: ROUTES.financeReceivables },
    { key: "ap", label: "We owe suppliers", value: money(facts.payables, cur), href: `${ROUTES.financeReports}?tab=balance-sheet` },
    { key: "profit", label: "Profit this month", value: money(facts.profitMonth, cur), bad: facts.profitMonth < 0, href: `${ROUTES.financeReports}?tab=pnl` },
  ] : [];
  const attention: Attention[] = [];
  if ((toApprove.count ?? 0) > 0) attention.push({ key: "approve", label: "Journals to approve", count: toApprove.count ?? 0, href: `${ROUTES.financeLedger}?tab=journals` });
  if ((failed.count ?? 0) > 0) attention.push({ key: "queue", label: "Documents not posted", count: failed.count ?? 0, href: ROUTES.finance });
  return { figures, attention };
}
