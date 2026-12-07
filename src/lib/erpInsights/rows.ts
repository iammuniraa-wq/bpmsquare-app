import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isSchemaPending } from "@/lib/marketing/pending";

// Narrow reads of the two read-back tables for the dashboard blocks, Talk to data and the daily snapshot. Every query names the tenant; a table the
// owner has not created yet (migration 0270 pending) answers `pending: true`, never an exception.

const PAGE = 1000;
const PARALLEL = 5;

export type TableRead<T> = { rows: T[]; pending: boolean; truncated: boolean };

export async function readTable<T>(admin: SupabaseClient, table: "erp_production_orders" | "erp_item_requirements", cols: string, tenantId: string, cap = 50_000): Promise<TableRead<T>> {
  const head = await admin.from(table).select("id", { count: "exact", head: true }).eq("tenant_id", tenantId);
  if (head.error) return { rows: [], pending: isSchemaPending(head.error), truncated: false };
  const total = Math.min(head.count ?? 0, cap);
  const offsets: number[] = [];
  for (let from = 0; from < total; from += PAGE) offsets.push(from);
  const rows: T[] = [];
  for (let i = 0; i < offsets.length; i += PARALLEL) {
    const pages = await Promise.all(offsets.slice(i, i + PARALLEL).map((from) =>
      admin.from(table).select(cols).eq("tenant_id", tenantId).order("id").range(from, from + PAGE - 1)));
    for (const p of pages) {
      if (p.error) return { rows, pending: isSchemaPending(p.error), truncated: true };
      rows.push(...((p.data ?? []) as unknown as T[]));
    }
  }
  return { rows, pending: false, truncated: (head.count ?? 0) > cap };
}
