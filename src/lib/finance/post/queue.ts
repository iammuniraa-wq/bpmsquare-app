import "server-only";
import { after } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminSupabase } from "@/lib/supabase-server";
import { postSource } from "./dispatch";

// The posting queue (design 6.1): documents Finance does not own are queued by a database trigger and posted here, by the
// routes that changed them (after the response), by the cron every five minutes and when a finance page opens. A row that
// cannot post is marked failed with the reason and waits for Retry; the document's own action has already succeeded.

export type DrainResult = { posted: number; skipped: number; failed: number; left: number };

export async function drainQueue(admin: SupabaseClient, tenantId: string, limit = 50): Promise<DrainResult> {
  const out: DrainResult = { posted: 0, skipped: 0, failed: 0, left: 0 };
  const { data, error } = await admin.rpc("fin_queue_claim", { p_tenant: tenantId, p_limit: limit });
  if (error) return out;
  for (const row of (data ?? []) as { id: string; source_type: "invoice" | "stock_document"; source_id: string; event: string; actor_id: string | null }[]) {
    let result;
    try {
      result = await postSource(admin, tenantId, { type: row.source_type, id: row.source_id, event: row.event, actorId: row.actor_id });
    } catch (e) {
      result = { error: e instanceof Error ? e.message : "Posting failed" };
    }
    const status = "entryId" in result ? "done" : "skipped" in result ? "skipped" : "failed";
    await admin.rpc("fin_queue_finish", {
      p_tenant: tenantId, p_id: row.id, p_status: status, p_entry_id: "entryId" in result ? result.entryId : null,
      p_error: "skipped" in result ? result.skipped : "error" in result ? result.error : null,
    });
    if (status === "done") out.posted++; else if (status === "skipped") out.skipped++; else out.failed++;
  }
  const { count } = await admin.from("fin_queue").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId).eq("status", "pending");
  out.left = count ?? 0;
  return out;
}

/** Best effort after a route's own write: never throws, never delays the answer beyond the call itself. */
export async function drainQuietly(admin: SupabaseClient, tenantId: string): Promise<void> {
  try { await drainQueue(admin, tenantId, 20); } catch (e) { console.error("[finance] queue", e instanceof Error ? e.message : e); }
}

/** Posts what an invoice route just queued once its answer has gone (after()); outside a request, a detached promise. */
export function drainAfterResponse(tenantId: string): void {
  const run = () => drainQuietly(createAdminSupabase(), tenantId);
  try {
    after(run);
  } catch {
    void run();
  }
}
