import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isUuid } from "./server";
import { parseSerials } from "./serials";
import { toBaseQty, type UomRow } from "./uom";

// Lines of a journal or a transfer as they arrive in a request. Every id on them is foreign input: items, bins, batches and
// reasons must resolve to this workspace (and a bin to the right warehouse, a batch to its item) before anything is stored.

export type RawLine = Record<string, unknown>;

export type ResolvedLine = {
  line_no: number; product_id: string; qty: number; uom: string; qty_base: number;
  bin_id: string | null; to_bin_id: string | null; batch_id: string | null; batch_no: string | null;
  expiry_date: string | null; unit_cost: number | null; reason_id: string | null; note: string | null; serials?: string[];
};

type Opts = { warehouseId: string; toWarehouseId?: string; receiving: boolean; serials?: boolean };

const text = (v: unknown, max = 200) => String(v ?? "").trim().slice(0, max) || null;

export async function resolveLines(
  db: SupabaseClient, tenantId: string, raw: unknown, opts: Opts,
): Promise<{ ok: true; lines: ResolvedLine[] } | { ok: false; error: string; status: number }> {
  const fail = (error: string, status = 422) => ({ ok: false as const, error, status });
  if (!Array.isArray(raw) || raw.length === 0) return fail("Add at least one line", 400);
  if (raw.length > 500) return fail("At most 500 lines", 400);
  const rows = raw as RawLine[];

  const ids = (key: string) => [...new Set(rows.map((r) => r[key]).filter((v): v is string => v !== null && v !== undefined && v !== ""))];
  const load = async <T extends { id: string }>(table: string, cols: string, wanted: string[]): Promise<Map<string, T>> => {
    const valid = wanted.filter(isUuid);
    if (valid.length === 0) return new Map();
    const { data } = await db.from(table).select(cols).eq("tenant_id", tenantId).in("id", valid);
    return new Map(((data ?? []) as unknown as T[]).map((x) => [x.id, x]));
  };

  const productIds = ids("product_id");
  const [products, bins, batches, reasons] = await Promise.all([
    load<{ id: string; name: string; uom: string | null; stock_managed: boolean; track_batch: boolean }>("products", "id, name, uom, stock_managed, track_batch", productIds),
    load<{ id: string; warehouse_id: string }>("warehouse_bins", "id, warehouse_id", [...ids("bin_id"), ...ids("to_bin_id")]),
    load<{ id: string; product_id: string }>("stock_batches", "id, product_id", ids("batch_id")),
    load<{ id: string }>("logistics_reasons", "id", ids("reason_id")),
  ]);
  const uoms = new Map<string, UomRow[]>();
  if (products.size > 0) {
    const { data } = await db.from("product_uoms").select("product_id, uom, factor").eq("tenant_id", tenantId).in("product_id", [...products.keys()]);
    for (const u of (data ?? []) as { product_id: string; uom: string; factor: number }[]) {
      uoms.set(u.product_id, [...(uoms.get(u.product_id) ?? []), { uom: u.uom, factor: Number(u.factor) }]);
    }
  }

  const out: ResolvedLine[] = [];
  for (const [i, r] of rows.entries()) {
    const n = i + 1;
    const product = products.get(String(r.product_id));
    if (!product) return fail(`Line ${n}: item not found`);
    if (!product.stock_managed) return fail(`Line ${n}: ${product.name} is not kept in stock`);
    const q = toBaseQty(Number(r.qty), r.uom as string, product.uom, uoms.get(product.id) ?? []);
    if (!q.ok) return fail(`Line ${n}: ${q.error}`);
    const bin = (value: unknown, warehouseId: string): string | null | false => {
      if (!value) return null;
      const b = bins.get(String(value));
      return b && b.warehouse_id === warehouseId ? b.id : false;
    };
    const fromBin = bin(r.bin_id, opts.warehouseId);
    const toBin = bin(r.to_bin_id, opts.toWarehouseId ?? opts.warehouseId);
    if (fromBin === false || toBin === false) return fail(`Line ${n}: bin not found in this warehouse`);
    let batchId: string | null = null;
    if (r.batch_id) {
      const b = batches.get(String(r.batch_id));
      if (!b || b.product_id !== product.id) return fail(`Line ${n}: batch not found for this item`);
      batchId = b.id;
    }
    const batchNo = text(r.batch_no, 60);
    // An issue names an existing batch by its number.
    if (!batchId && batchNo && !opts.receiving) {
      const { data } = await db.from("stock_batches").select("id").eq("tenant_id", tenantId).eq("product_id", product.id).eq("batch_no", batchNo).maybeSingle();
      if (!data) return fail(`Line ${n}: batch ${batchNo} not found for this item`);
      batchId = (data as { id: string }).id;
    }
    if (product.track_batch && !batchId && !(opts.receiving && batchNo)) return fail(`Line ${n}: ${product.name} needs a batch`);
    if (r.reason_id && !reasons.has(String(r.reason_id))) return fail(`Line ${n}: reason not found`);
    const cost = r.unit_cost === null || r.unit_cost === undefined || r.unit_cost === "" ? null : Number(r.unit_cost);
    if (cost !== null && (!Number.isFinite(cost) || cost < 0 || cost >= 1e9)) return fail(`Line ${n}: cost is not a valid amount`);
    const expiry = text(r.expiry_date, 10);
    if (expiry && !/^\d{4}-\d{2}-\d{2}$/.test(expiry)) return fail(`Line ${n}: expiry date is not a date`);
    out.push({
      line_no: n, product_id: product.id, qty: Number(r.qty), uom: q.uom, qty_base: q.qtyBase,
      bin_id: fromBin, to_bin_id: toBin, batch_id: batchId, batch_no: batchNo, expiry_date: expiry,
      // A cost is typed per entered unit and stored per base unit.
      unit_cost: opts.receiving && cost !== null ? Math.round((cost * Number(r.qty) / q.qtyBase) * 1e6) / 1e6 : null,
      reason_id: (r.reason_id as string) || null, note: text(r.note),
      // Only adjustments carry serials; the column is left out when there are none.
      ...(opts.serials && parseSerials(r.serials).length ? { serials: parseSerials(r.serials) } : {}),
    });
  }
  return { ok: true, lines: out };
}
