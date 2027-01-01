import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ROUTES } from "@/lib/constants";

// Period close checklist (design F3): what is still open for a month before it is closed. Blocking items are the ones
// fin_set_period itself refuses on (documents waiting to post up to the period end); the rest are reminders.

export type CloseItem = { key: string; label: string; count: number; blocking: boolean; href: string };

async function count(q: PromiseLike<{ count: number | null; error: { code?: string } | null }>): Promise<number> {
  const { count: n, error } = await q;
  return error ? 0 : n ?? 0;
}

export async function closeChecklist(admin: SupabaseClient, tenantId: string, period: { start_date: string; end_date: string }): Promise<CloseItem[]> {
  const head = { count: "exact" as const, head: true };
  const [queue, drafts, submitted, undated] = await Promise.all([
    count(admin.from("fin_queue").select("id", head).eq("tenant_id", tenantId).in("status", ["pending", "failed"]).lte("created_at", `${period.end_date}T23:59:59.999Z`)),
    count(admin.from("fin_journals").select("id", head).eq("tenant_id", tenantId).eq("status", "draft").gte("journal_date", period.start_date).lte("journal_date", period.end_date)),
    count(admin.from("fin_journals").select("id", head).eq("tenant_id", tenantId).eq("status", "submitted").gte("journal_date", period.start_date).lte("journal_date", period.end_date)),
    count(admin.from("fin_entries").select("id", head).eq("tenant_id", tenantId).eq("date_shifted", true).gte("entry_date", period.start_date).lte("entry_date", period.end_date)),
  ]);
  return [
    { key: "queue", label: "Documents waiting to post", count: queue, blocking: true, href: ROUTES.finance },
    { key: "submitted", label: "Journals waiting for approval", count: submitted, blocking: false, href: ROUTES.financeLedger },
    { key: "drafts", label: "Draft journals dated in the month", count: drafts, blocking: false, href: ROUTES.financeLedger },
    { key: "shifted", label: "Entries moved into this month from a closed one", count: undated, blocking: false, href: `${ROUTES.financeLedger}?tab=entries` },
  ];
}
