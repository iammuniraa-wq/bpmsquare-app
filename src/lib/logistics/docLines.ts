import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

/** Lines of one document with the item, bin and batch names a screen shows. `table` and `parent` come from the caller's code. */
export async function loadDocLines(db: SupabaseClient, tenantId: string, table: "stock_journal_lines" | "stock_transfer_lines" | "stock_count_lines", parent: string, id: string) {
  const { data, error } = await db.from(table).select("*").eq("tenant_id", tenantId).eq(parent, id).order(table === "stock_count_lines" ? "created_at" : "line_no").order("id").limit(1000);
  if (error) return { lines: [], error };
  const rows = (data ?? []) as Record<string, unknown>[];
  const lookup = async (t: string, cols: string, keys: string[]) => {
    const ids = [...new Set(rows.flatMap((r) => keys.map((k) => r[k])).filter(Boolean))] as string[];
    if (ids.length === 0) return new Map<string, Record<string, string>>();
    const { data: found } = await db.from(t).select(cols).eq("tenant_id", tenantId).in("id", ids);
    return new Map(((found ?? []) as unknown as Record<string, string>[]).map((x) => [x.id, x]));
  };
  const [products, bins, batches] = await Promise.all([
    lookup("products", "id, ref, name, sku, uom, track_serial", ["product_id"]),
    lookup("warehouse_bins", "id, code", ["bin_id", "from_bin_id", "to_bin_id"]),
    lookup("stock_batches", "id, batch_no", ["batch_id"]),
  ]);
  return {
    error: null,
    lines: rows.map((r) => ({
      ...r,
      product: products.get(r.product_id as string) ?? null,
      bin_code: bins.get((r.bin_id ?? r.from_bin_id) as string)?.code ?? null,
      to_bin_code: bins.get(r.to_bin_id as string)?.code ?? null,
      batch: batches.get(r.batch_id as string)?.batch_no ?? (r.batch_no as string | null) ?? null,
    })),
  };
}
