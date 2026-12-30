import "server-only";
import { createAdminSupabase } from "@/lib/supabase-server";
import type { QueryableField } from "./query";

// Logistics for the v1 API, Talk to data and Reports. Deliberately never selected: unit_cost, value and average cost
// (internal margin data), ship-to, driver name and phone, proof-of-delivery name and notes (free text that can name people).

const f = (path: string, type: QueryableField["type"], searchable = false): QueryableField => ({ path, type, ...(searchable ? { searchable } : {}) });

export const WAREHOUSE_FIELDS = [f("id", "string"), f("code", "string", true), f("name", "string", true), f("city", "string", true), f("status", "string"), f("bins_enabled", "boolean")];
export const STOCK_FIELDS = [
  f("product_id", "string"), f("product.name", "string", true), f("product.sku", "string", true), f("warehouse.code", "string", true),
  f("on_hand", "number"), f("in_quality", "number"), f("blocked", "number"), f("in_transit", "number"), f("reserved", "number"), f("in_picking", "number"), f("available", "number"),
];
export const STOCK_MOVEMENT_FIELDS = [
  f("id", "string"), f("created_at", "date"), f("movement_type", "string"), f("direction", "number"), f("qty", "number"), f("stock_status", "string"), f("is_reversal", "boolean"),
  f("product.name", "string", true), f("product.sku", "string", true), f("warehouse.code", "string", true),
];
export const DELIVERY_FIELDS = [
  f("id", "string"), f("ref", "string", true), f("kind", "string"), f("status", "string"), f("planned_date", "date"), f("shipped_at", "date"), f("delivered_at", "date"),
  f("tracking_no", "string", true), f("package_count", "number"), f("total_weight_kg", "number"), f("created_at", "date"),
  f("account.id", "string"), f("account.name", "string", true), f("sales_order.ref", "string", true), f("warehouse.code", "string"),
];
export const GOODS_RECEIPT_FIELDS = [
  f("id", "string"), f("ref", "string", true), f("kind", "string"), f("status", "string"), f("received_date", "date"), f("putaway_status", "string"), f("quality_status", "string"),
  f("created_at", "date"), f("supplier.name", "string", true), f("purchase_order.ref", "string", true), f("warehouse.code", "string"),
];

// PostgREST returns at most 1000 rows a request.
async function all(tenantId: string, table: string, columns: string, order: string, max = 10000): Promise<Record<string, unknown>[]> {
  const admin = createAdminSupabase();
  const out: Record<string, unknown>[] = [];
  for (let from = 0; from < max; from += 1000) {
    const { data, error } = await admin.from(table).select(columns).eq("tenant_id", tenantId).order(order, { ascending: false }).range(from, from + 999);
    // A missing table means the migrations are pending: nothing to show yet.
    if (error) return out;
    out.push(...((data ?? []) as unknown as Record<string, unknown>[]));
    if ((data ?? []).length < 1000) break;
  }
  return out;
}

const one = (v: unknown) => (Array.isArray(v) ? v[0] : v) ?? null;

export const loadWarehousesForApi = async (tenantId: string) =>
  (await all(tenantId, "warehouses", "id, code, name, address, city, country, status, bins_enabled, custom_data, created_at", "created_at"))
    .map((r) => ({ ...r, _links: { self: `/api/v1/warehouses/${r.id}` } }));

/** One row per item and warehouse. */
export async function loadStockForApi(tenantId: string): Promise<Record<string, unknown>[]> {
  const rows = await all(tenantId, "stock_availability", "product_id, warehouse_id, on_hand, in_quality, blocked, in_transit, reserved, in_picking, available", "product_id");
  const [products, warehouses] = await Promise.all([all(tenantId, "products", "id, name, sku, uom", "id"), all(tenantId, "warehouses", "id, code, name", "id")]);
  const p = new Map(products.map((x) => [x.id, x]));
  const w = new Map(warehouses.map((x) => [x.id, x]));
  return rows.map((r) => ({ ...r, product: p.get(r.product_id) ?? null, warehouse: w.get(r.warehouse_id) ?? null }));
}

export const loadStockMovementsForApi = async (tenantId: string) =>
  (await all(tenantId, "stock_movements", "id, created_at, movement_type, direction, qty, stock_status, is_reversal, product_id, warehouse_id, document_id, source_line_type, source_line_id, products(name, sku), warehouses(code)", "created_at"))
    .map(({ products, warehouses, ...r }) => ({ ...r, product: one(products), warehouse: one(warehouses) }));

export const loadDeliveriesForApi = async (tenantId: string) =>
  (await all(tenantId, "deliveries", "id, ref, kind, status, planned_date, shipped_at, delivered_at, carrier_id, tracking_no, package_count, total_weight_kg, account_id, sales_order_id, warehouse_id, custom_data, created_at, updated_at, accounts(id, name), sales_orders(ref), warehouses(code)", "created_at"))
    .map(({ accounts, sales_orders, warehouses, ...r }) => ({ ...r, account: one(accounts), sales_order: one(sales_orders), warehouse: one(warehouses), _links: { self: `/api/v1/deliveries/${r.id}` } }));

export const loadGoodsReceiptsForApi = async (tenantId: string) =>
  (await all(tenantId, "goods_receipts", "id, ref, kind, status, received_date, putaway_status, quality_status, supplier_id, purchase_order_id, warehouse_id, custom_data, created_at, updated_at, suppliers(name), purchase_orders(ref), warehouses(code)", "created_at"))
    .map(({ suppliers, purchase_orders, warehouses, ...r }) => ({ ...r, supplier: one(suppliers), purchase_order: one(purchase_orders), warehouse: one(warehouses), _links: { self: `/api/v1/goods-receipts/${r.id}` } }));

/** One delivery or goods receipt with its lines (no cost), or null when it is not this workspace's. */
export async function loadLogisticsDocForApi(tenantId: string, kind: "delivery" | "goods_receipt", id: string) {
  const rows = kind === "delivery" ? await loadDeliveriesForApi(tenantId) : await loadGoodsReceiptsForApi(tenantId);
  const header = rows.find((r) => (r as { id?: unknown }).id === id);
  if (!header) return null;
  const admin = createAdminSupabase();
  const { data } = kind === "delivery"
    ? await admin.from("delivery_lines").select("id, line_no, product_id, description, qty, uom, qty_picked_base, qty_shipped_base, sales_order_line_id, products(name, sku)").eq("tenant_id", tenantId).eq("delivery_id", id).order("line_no")
    : await admin.from("goods_receipt_lines").select("id, line_no, product_id, description, qty, qty_expected, uom, batch_no, expiry_date, purchase_order_line_id, products(name, sku)").eq("tenant_id", tenantId).eq("receipt_id", id).order("line_no");
  return { ...header, lines: (data ?? []).map((l) => { const { products, ...rest } = l as Record<string, unknown>; return { ...rest, product: one(products) }; }) };
}
