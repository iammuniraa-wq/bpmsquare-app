import "server-only";
import { revalidateTag } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { entityConfig } from "@/lib/connectors/d365/catalog";
import { odataString } from "@/lib/connectors/d365/mapping";
import { CONNECTOR_ID, clientFor, loadD365 } from "@/lib/connectors/d365/server";
import { itemNumberOf } from "@/lib/connectors/d365/itemPush/bodies";
import { plainError, readItemPushSettings } from "@/lib/connectors/d365/itemPush/server";
import type { D365Client } from "@/lib/connectors/d365/odata";
import { chunk, mapProductionOrder, SAFE_PROJECT_ID } from "@/lib/erpInsights/pure";
import { readbackTag } from "@/lib/erpInsights/readback";
import { isMissingSchema } from "@/lib/tender/server";
import type { VOrder } from "@/lib/productionVisualize/pure";
import { productionRows, productionSummary, type ProductionRow, type ProductionSummary } from "./production";

// The production orders of one contract project: the stored read-back copy, and a live read of just this project's items. An order belongs to the
// project when its item was made from one of the project's drawings, or is numbered after the D365 project. GET only towards the ERP. Every query
// names the tenant; the caller has already opened the project for this workspace.

const COLS = "id, order_ref, project_ref, project_id, item_ref, item_name, status, qty, qty_remaining, due_date, started_at, as_of";
type Project = { id: string; erp_id: string | null };

/** D365 item number (upper case) -> the drawing it was made from. */
async function itemsOf(admin: SupabaseClient, tenantId: string, projectId: string, prefix: string): Promise<Map<string, { id: string; no: string; item: string }>> {
  const { data, error } = await admin.from("element_items").select("sku, drawing_id").eq("tenant_id", tenantId).eq("project_id", projectId).limit(1000);
  if (error || !data?.length) return new Map();
  const items = data as { sku: string; drawing_id: string | null }[];
  const ids = [...new Set(items.map((i) => i.drawing_id).filter((x): x is string => !!x))];
  const { data: dr } = ids.length ? await admin.from("drawings").select("id, drawing_no").eq("tenant_id", tenantId).in("id", ids) : { data: [] };
  const no = new Map(((dr ?? []) as { id: string; drawing_no: string }[]).map((d) => [d.id, d.drawing_no]));
  return new Map(items.map((i) => { const item = itemNumberOf(i.sku, prefix); return [item.toUpperCase(), { id: i.drawing_id ?? "", no: no.get(i.drawing_id ?? "") ?? i.sku, item }]; }));
}

const prefixOf = async (admin: SupabaseClient, tenantId: string): Promise<string> => {
  const s = await readItemPushSettings(admin, tenantId);
  return s.ok ? s.prefix : "";
};

export type ProjectProduction = { pending: boolean; asOf: string | null; rows: ProductionRow[]; summary: ProductionSummary };

export async function projectProduction(admin: SupabaseClient, tenantId: string, p: Project, now: Date = new Date()): Promise<ProjectProduction> {
  const items = await itemsOf(admin, tenantId, p.id, await prefixOf(admin, tenantId));
  const rows: (VOrder & { as_of: string | null })[] = [];
  const mine = await admin.from("erp_production_orders").select(COLS).eq("tenant_id", tenantId).eq("project_id", p.id).limit(1000);
  if (mine.error) return { pending: isMissingSchema(mine.error), asOf: null, rows: [], summary: productionSummary([]) };
  rows.push(...((mine.data ?? []) as typeof rows));
  const seen = new Set(rows.map((r) => r.id));
  for (const part of chunk([...items.values()].map((i) => i.item), 100)) {
    const { data } = await admin.from("erp_production_orders").select(COLS).eq("tenant_id", tenantId).in("item_ref", part).limit(1000);
    for (const r of (data ?? []) as typeof rows) if (!seen.has(r.id)) { seen.add(r.id); rows.push(r); }
  }
  const out = productionRows(rows, new Map([...items].filter(([, d]) => d.id).map(([k, d]) => [k, { id: d.id, no: d.no }])), now.toISOString().slice(0, 10));
  return { pending: false, asOf: rows.reduce<string | null>((m, r) => (r.as_of && (!m || r.as_of > m) ? r.as_of : m), null), rows: out, summary: productionSummary(out) };
}

/** Reads this project's production orders from D365 now and keeps them in the read-back copy, tied to the project. */
export async function refreshProjectProduction(admin: SupabaseClient, tenantId: string, p: Project, http?: Pick<D365Client, "get">): Promise<{ ok: true; found: number } | { ok: false; status: number; error: string }> {
  const { data: t } = await admin.from("tenants").select("is_demo").eq("id", tenantId).maybeSingle();
  if ((t as { is_demo?: boolean } | null)?.is_demo === true) return { ok: false, status: 409, error: "This is a demo workspace: the ERP is not read." };
  const loaded = await loadD365(admin, tenantId);
  if (!loaded || loaded.cfg.product !== "fo" || !loaded.cfg.company) return { ok: false, status: 409, error: "Dynamics 365 is not connected." };
  const ec = entityConfig(loaded.cfg, "production_orders");
  const itemField = ec?.field_map.item_ref;
  if (!ec || !itemField || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(itemField)) return { ok: false, status: 409, error: "The production orders table is not set up on the connection." };
  const items = [...(await itemsOf(admin, tenantId, p.id, await prefixOf(admin, tenantId))).values()].map((i) => i.item);
  const terms = items.map((i) => `${itemField} eq ${odataString(i)}`);
  if (p.erp_id && SAFE_PROJECT_ID.test(p.erp_id)) terms.push(`${itemField} eq ${odataString(`${p.erp_id}-*`)}`);
  if (!terms.length) return { ok: true, found: 0 };
  const now = new Date().toISOString();
  const keep: Record<string, unknown>[] = [];
  try {
    const client = http ?? (await clientFor(admin, tenantId, loaded.cfg, loaded.creds, Date.now() + 50_000));
    const select = [...new Set([ec.id_field, ...Object.values(ec.field_map)])].filter((f) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(f)).join(",");
    for (const part of chunk(terms, 20)) {
      const res = (await client.get(ec.entity_set, { $select: select, $filter: `dataAreaId eq ${odataString(loaded.cfg.company.toLowerCase())} and (${part.join(" or ")})`, $top: "1000", "cross-company": "true" })) as { value?: Record<string, unknown>[] };
      for (const raw of res.value ?? []) {
        const o = mapProductionOrder(raw, ec.field_map);
        if (o) keep.push({ tenant_id: tenantId, connection_id: CONNECTOR_ID, ...o, project_ref: o.project_ref ?? p.erp_id, project_id: p.id, as_of: now });
      }
    }
  } catch (e) {
    return { ok: false, status: 502, error: plainError(e) };
  }
  const unique = [...new Map(keep.map((r) => [String(r.external_id), r])).values()];
  for (const part of chunk(unique, 200)) {
    const { error } = await admin.from("erp_production_orders").upsert(part, { onConflict: "tenant_id,connection_id,external_id" });
    if (error) return isMissingSchema(error) ? { ok: false, status: 503, error: "This needs a database update (migration 0270)." } : { ok: false, status: 500, error: "The production orders could not be saved." };
  }
  try { revalidateTag(readbackTag(tenantId), "max"); } catch { /* outside a request: nothing cached to refresh */ }
  return { ok: true, found: unique.length };
}
