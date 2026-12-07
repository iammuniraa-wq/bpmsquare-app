import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { QueryableField } from "@/lib/api/query";
import { insightsSettings, isLate } from "./pure";
import { readTable } from "./rows";

// The read-back tables as Talk to data sees them: one row per production order and one per item requirement copied from the ERP. Asked with the
// "contract_projects" scope (explicit scope only: the all-objects wildcard never reaches it). Quantities, dates and statuses only. No cost, price or
// margin is selected here, and the tables hold none (the read-back never maps one).

export const ERP_INSIGHTS_API_SCOPE = "contract_projects";

export const ERP_PRODUCTION_ORDER_FIELDS: QueryableField[] = [
  { path: "id", type: "string" },
  { path: "order_ref", type: "string", searchable: true },
  { path: "project_ref", type: "string", searchable: true },
  { path: "project.name", type: "string", searchable: true },
  { path: "item_ref", type: "string", searchable: true },
  { path: "item_name", type: "string", searchable: true },
  { path: "status", type: "string" },
  { path: "qty", type: "number" },
  { path: "qty_remaining", type: "number" },
  { path: "due_date", type: "date" },
  { path: "started_at", type: "date" },
  { path: "is_late", type: "boolean" },
  { path: "as_of", type: "date" },
];

export const ERP_ITEM_REQUIREMENT_FIELDS: QueryableField[] = [
  { path: "id", type: "string" },
  { path: "project_ref", type: "string", searchable: true },
  { path: "project.name", type: "string", searchable: true },
  { path: "customer_name", type: "string", searchable: true },
  { path: "item_ref", type: "string", searchable: true },
  { path: "qty", type: "number" },
  { path: "requested_date", type: "date" },
  { path: "shipping_date", type: "date" },
  { path: "status", type: "string" },
  { path: "has_order", type: "boolean" },
  { path: "order_status", type: "string" },
  { path: "as_of", type: "date" },
];

type OrderCols = { id: string; order_ref: string; project_ref: string | null; project_id: string | null; item_ref: string | null; item_name: string | null; status: string | null; qty: number | null; qty_remaining: number | null; due_date: string | null; started_at: string | null; as_of: string | null };
type ReqCols = { id: string; project_ref: string | null; project_id: string | null; customer_name: string | null; item_ref: string | null; qty: number | null; requested_date: string | null; shipping_date: string | null; status: string | null; production_order_ref: string | null; as_of: string | null };

async function gate(admin: SupabaseClient, tenantId: string) {
  const { data: t } = await admin.from("tenants").select("features").eq("id", tenantId).maybeSingle();
  const f = (t?.features ?? {}) as { erp_insights?: boolean; contract_projects?: boolean };
  if (f.erp_insights !== true || f.contract_projects !== true) return null;
  const { data: c } = await admin.from("tenant_connectors").select("config").eq("tenant_id", tenantId).eq("connector_id", "dynamics365").maybeSingle();
  const settings = insightsSettings((c?.config ?? {}) as Parameters<typeof insightsSettings>[0]);
  const { data: p } = await admin.from("contract_projects").select("id, name").eq("tenant_id", tenantId).limit(5000);
  const names = new Map(((p ?? []) as { id: string; name: string }[]).map((x) => [x.id, x.name]));
  return { finished: settings.finished_statuses, names };
}

export async function loadErpProductionOrders(admin: SupabaseClient, tenantId: string, now = new Date()): Promise<Record<string, unknown>[]> {
  const g = await gate(admin, tenantId);
  if (!g) return [];
  const t = await readTable<OrderCols>(admin, "erp_production_orders", "id, order_ref, project_ref, project_id, item_ref, item_name, status, qty, qty_remaining, due_date, started_at, as_of", tenantId);
  const today = now.toISOString().slice(0, 10);
  return t.rows.map((r) => ({
    id: r.id, order_ref: r.order_ref, project_ref: r.project_ref, project: { name: r.project_id ? g.names.get(r.project_id) ?? null : null },
    item_ref: r.item_ref, item_name: r.item_name, status: r.status, qty: r.qty, qty_remaining: r.qty_remaining,
    due_date: r.due_date, started_at: r.started_at, is_late: isLate(r, g.finished, today), as_of: r.as_of,
  }));
}

export async function loadErpItemRequirements(admin: SupabaseClient, tenantId: string): Promise<Record<string, unknown>[]> {
  const g = await gate(admin, tenantId);
  if (!g) return [];
  const [reqs, orders] = await Promise.all([
    readTable<ReqCols>(admin, "erp_item_requirements", "id, project_ref, project_id, customer_name, item_ref, qty, requested_date, shipping_date, status, production_order_ref, as_of", tenantId),
    readTable<{ id: string; order_ref: string; status: string | null }>(admin, "erp_production_orders", "id, order_ref, status", tenantId),
  ]);
  const byRef = new Map(orders.rows.map((o) => [o.order_ref, o.status]));
  return reqs.rows.map((r) => {
    const ref = r.production_order_ref;
    return {
      id: r.id, project_ref: r.project_ref, project: { name: r.project_id ? g.names.get(r.project_id) ?? null : null },
      customer_name: r.customer_name, item_ref: r.item_ref, qty: r.qty, requested_date: r.requested_date, shipping_date: r.shipping_date, status: r.status,
      has_order: !!ref && byRef.has(ref), order_status: ref ? byRef.get(ref) ?? null : null, as_of: r.as_of,
    };
  });
}
