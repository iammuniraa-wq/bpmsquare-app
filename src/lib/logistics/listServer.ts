import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

// The list columns of receipts and deliveries, shared by the list routes and the Logistics overview.
export const RECEIPT_LIST_SELECT =
  "id, ref, kind, status, putaway_status, quality_status, expected_date, received_date, created_at, delivery_id, suppliers(name), purchase_orders(ref), accounts(name), warehouses!goods_receipts_tenant_id_warehouse_id_fkey(code)";
export const DELIVERY_LIST_SELECT =
  "id, ref, kind, status, planned_date, shipped_at, goods_receipt_id, accounts(name), suppliers(name), sales_orders(ref), warehouses(code)";

export type ReturnSource = { id: string; ref: string; party: string | null; order_ref: string | null };

type ReceiptRow = { kind?: string; delivery_id?: string | null };
type DeliveryRow = { kind?: string; goods_receipt_id?: string | null };

const ids = (values: (string | null | undefined)[]) => [...new Set(values.filter((v): v is string => !!v))];

// delivery_id / goods_receipt_id carry no foreign key, so PostgREST cannot embed them; one batched read per page instead.

/** Adds the delivery a customer return came back from (its ref, customer and sales order). */
export async function withReturnDelivery<R extends ReceiptRow>(supabase: SupabaseClient, tenantId: string, rows: R[]): Promise<(R & { return_of: ReturnSource | null })[]> {
  const want = ids(rows.filter((r) => r.kind === "customer_return").map((r) => r.delivery_id));
  const found = new Map<string, ReturnSource>();
  if (want.length) {
    const { data } = await supabase.from("deliveries").select("id, ref, accounts(name), sales_orders(ref)").eq("tenant_id", tenantId).in("id", want);
    for (const d of (data ?? []) as unknown as { id: string; ref: string; accounts: { name: string } | null; sales_orders: { ref: string } | null }[]) {
      found.set(d.id, { id: d.id, ref: d.ref, party: d.accounts?.name ?? null, order_ref: d.sales_orders?.ref ?? null });
    }
  }
  return rows.map((r) => ({ ...r, return_of: (r.kind === "customer_return" && r.delivery_id && found.get(r.delivery_id)) || null }));
}

/** Adds the receipt a return to the supplier goes back against (its ref, supplier and purchase order). */
export async function withReturnReceipt<R extends DeliveryRow>(supabase: SupabaseClient, tenantId: string, rows: R[]): Promise<(R & { return_of: ReturnSource | null })[]> {
  const want = ids(rows.filter((r) => r.kind === "supplier_return").map((r) => r.goods_receipt_id));
  const found = new Map<string, ReturnSource>();
  if (want.length) {
    const { data } = await supabase.from("goods_receipts").select("id, ref, suppliers(name), purchase_orders(ref)").eq("tenant_id", tenantId).in("id", want);
    for (const g of (data ?? []) as unknown as { id: string; ref: string; suppliers: { name: string } | null; purchase_orders: { ref: string } | null }[]) {
      found.set(g.id, { id: g.id, ref: g.ref, party: g.suppliers?.name ?? null, order_ref: g.purchase_orders?.ref ?? null });
    }
  }
  return rows.map((r) => ({ ...r, return_of: (r.kind === "supplier_return" && r.goods_receipt_id && found.get(r.goods_receipt_id)) || null }));
}
