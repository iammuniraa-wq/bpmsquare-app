import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { TenantFeatures } from "@/lib/constants";
import { itemNumberOf } from "@/lib/connectors/d365/itemPush/bodies";
import { readItemPushSettings } from "@/lib/connectors/d365/itemPush/server";
import { chunk } from "@/lib/erpInsights/pure";
import { readAllPages } from "@/lib/pagedRead";
import { ordersOfEntry, placesOfOrders, type OrderKey, type OrderPlaces, type PlacedPiece } from "./orderPlaces";
import { mouldLabel } from "./rules";
import { loadMouldsByIds } from "./server";

// Joins the D365 production orders (the stored read-back) and the pieces of the production plan, by the D365 item number. Read only; every query
// names the tenant. A workspace without the plan, or a table that is not there yet, simply has no answer.

const PART = 100;
type Item = { id: string; sku: string };

async function rowsIn<T>(admin: SupabaseClient, tenantId: string, table: string, cols: string, column: string, values: readonly string[]): Promise<T[]> {
  const parts = chunk([...new Set(values)], PART);
  const got = await Promise.all(parts.map((part) => readAllPages<T>((lo, hi) => admin.from(table).select(cols).eq("tenant_id", tenantId).in(column, part).order("id").range(lo, hi) as never)));
  return got.flatMap((g) => (g.error ? [] : g.data ?? []));
}

async function setup(admin: SupabaseClient, tenantId: string): Promise<{ prefix: string; visualize: boolean } | null> {
  const [{ data }, s] = await Promise.all([admin.from("tenants").select("features").eq("id", tenantId).maybeSingle(), readItemPushSettings(admin, tenantId)]);
  const features = (data as { features?: Partial<TenantFeatures> } | null)?.features ?? {};
  if (features.production_plan !== true) return null;
  return { prefix: s.ok ? s.prefix : "", visualize: features.production_visualize === true };
}

async function join(admin: SupabaseClient, tenantId: string, items: readonly Item[], prefix: string): Promise<{ orders: (OrderKey & { status: string | null })[]; places: Map<string, OrderPlaces> }> {
  const none = { orders: [], places: new Map<string, OrderPlaces>() };
  if (!items.length) return none;
  const entries = await rowsIn<{ id: string; element_item_id: string; mould_id: string; plan_date: string; erp_order_ref: string | null }>(admin, tenantId, "production_plan_entries", "id, element_item_id, mould_id, plan_date, erp_order_ref", "element_item_id", items.map((i) => i.id));
  if (!entries.length) return none;
  const numberOf = new Map(items.map((i) => [i.id, itemNumberOf(i.sku, prefix)]));
  const planned = [...new Set(entries.map((e) => numberOf.get(e.element_item_id) as string))];
  const [moulds, orders] = await Promise.all([
    loadMouldsByIds(admin, tenantId, entries.map((e) => e.mould_id)),
    rowsIn<OrderKey & { status: string | null }>(admin, tenantId, "erp_production_orders", "id, order_ref, item_ref, due_date, status", "item_ref", planned),
  ]);
  const pieces: PlacedPiece[] = entries.flatMap((e) => {
    const m = moulds.get(e.mould_id);
    return m ? [{ entry_id: e.id, item_ref: numberOf.get(e.element_item_id) as string, plan_date: String(e.plan_date).slice(0, 10), table: m.erp_id, bay: m.erp_bay ?? null, mould: mouldLabel(m), order_ref: e.erp_order_ref }] : [];
  });
  return { orders, places: placesOfOrders(orders, pieces) };
}

/** Where the plan puts each of these orders. All orders of their items are read, so a place is only called certain when it is. */
export async function planPlacesOfOrders(admin: SupabaseClient, tenantId: string, orders: readonly { item_ref: string | null }[]): Promise<Map<string, OrderPlaces>> {
  try {
    const refs = [...new Set(orders.map((o) => o.item_ref).filter((x): x is string => !!x))];
    const s = refs.length ? await setup(admin, tenantId) : null;
    if (!s) return new Map();
    const skus = refs.filter((r) => r.startsWith(s.prefix)).map((r) => r.slice(s.prefix.length));
    return (await join(admin, tenantId, await rowsIn<Item>(admin, tenantId, "element_items", "id, sku", "sku", skus), s.prefix)).places;
  } catch {
    return new Map();
  }
}

export type PieceOrder = { id: string; order_ref: string; status: string | null; sure: boolean };

/** The D365 production orders of one planned piece. `open` = the workspace has the screen that shows an order. */
export async function ordersOfPiece(admin: SupabaseClient, tenantId: string, entry: { id: string; element_item_id: string }): Promise<{ orders: PieceOrder[]; open: boolean }> {
  const none = { orders: [], open: false };
  try {
    const s = await setup(admin, tenantId);
    if (!s) return none;
    const { orders, places } = await join(admin, tenantId, await rowsIn<Item>(admin, tenantId, "element_items", "id, sku", "id", [entry.element_item_id]), s.prefix);
    const byId = new Map(orders.map((o) => [o.id, o]));
    return { open: s.visualize, orders: ordersOfEntry(places, entry.id).flatMap(({ orderId, sure }) => { const o = byId.get(orderId); return o ? [{ id: o.id, order_ref: o.order_ref, status: o.status, sure }] : []; }) };
  } catch {
    return none;
  }
}
