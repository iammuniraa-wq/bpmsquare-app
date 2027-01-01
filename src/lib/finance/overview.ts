import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ROUTES } from "@/lib/constants";
import type { FinBooks } from "./types";

export type Figure = { key: string; label: string; value: string; sub?: string; href: string; bad?: boolean };
export type Attention = { key: string; label: string; count: number; href: string };

/** The four figures and the "needs attention" counts of the Overview (design 14.3). Later slices add their own. */
export async function overviewFacts(admin: SupabaseClient, tenantId: string, books: FinBooks): Promise<{ figures: Figure[]; attention: Attention[] }> {
  const count = (table: string) => admin.from(table).select("id", { count: "exact", head: true }).eq("tenant_id", tenantId);
  const [toApprove, drafts, entries] = await Promise.all([
    count("fin_journals").eq("status", "submitted"),
    count("fin_journals").eq("status", "draft"),
    count("fin_entries"),
  ]);
  const figures: Figure[] = [
    { key: "entries", label: "Posted entries", value: String(entries.count ?? 0), href: `${ROUTES.financeLedger}?tab=entries` },
    { key: "drafts", label: "Draft journals", value: String(drafts.count ?? 0), href: `${ROUTES.financeLedger}?tab=journals` },
    { key: "currency", label: "Currency of the books", value: books.base_currency, href: "/settings/finance" },
  ];
  const attention: Attention[] = [];
  if ((toApprove.count ?? 0) > 0) attention.push({ key: "approve", label: "Journals to approve", count: toApprove.count ?? 0, href: `${ROUTES.financeLedger}?tab=journals` });
  return { figures, attention };
}
