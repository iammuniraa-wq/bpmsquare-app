import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { OrderDraft, OrderResult } from "./release";

// The one call that makes production orders in the ERP. Everything else in the release (what is sent, what each answer does to a row) is in
// release.ts and works today; only this call waits for the connector.

export type OrderWriter = {
  /** False while the production-order write is not connected for this workspace: pieces are released here and wait. */
  wired: boolean;
  create(drafts: readonly OrderDraft[]): Promise<OrderResult[]>;
};

/**
 * Finance & Operations has a read-back of its production orders (the production_orders entity of the D365 connection) but the write is not
 * set up: the entity set, the field map and a test on UAT do not exist yet, so nothing is sent and nothing pretends to have been. When that
 * entity is added to the connection's catalog, only this function changes: it returns a writer that posts each draft and answers one result per
 * piece. The board and the routes already treat "no answer" as "waiting for D365".
 */
export async function orderWriterFor(_admin: SupabaseClient, _tenantId: string): Promise<OrderWriter> {
  return { wired: false, create: async () => [] };
}
