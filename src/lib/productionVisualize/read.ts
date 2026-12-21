import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchPublic } from "@/lib/net/safeHost";
import type { TenantFeatures } from "@/lib/constants";
import { entityConfig } from "@/lib/connectors/d365/catalog";
import type { D365VisualizeKey } from "@/lib/connectors/d365/types";
import {
  ALREADY_RUNNING, CONNECTOR_ID, RUN_BUDGET_MS, clientFor, finishRun, foCompanyQuery, loadD365, startRun, type PullResult, type RunCounts,
} from "@/lib/connectors/d365/server";
import { DEFAULT_FINISHED_STATUSES, chunk, formatDone, insightsSettings, statusIn } from "@/lib/erpInsights/pure";
import { missingProperty } from "@/lib/erpInsights/readback";
import { isSchemaPending } from "@/lib/marketing/pending";
import { PRODUCTION_VISUALIZE_PENDING, mapBomLine, mapOperation, mapResource, mapResourceGroup, orderNumbersFilter } from "./pure";

// The three "Visualize production orders" read-backs (route operations, BOM lines, resources). GET only: nothing is written to the ERP. DRAFT:
// the entity sets and field names in the catalog are unverified guesses and are corrected under Mapping. Operations and BOM are read for the OPEN
// production orders already kept in erp_production_orders (so run Production orders first); resources are read whole. Every query names the tenant.

type Row = Record<string, unknown>;
const TABLE: Record<D365VisualizeKey, string> = { production_operations: "erp_production_operations", production_bom: "erp_production_bom_lines", production_resources: "erp_production_resources" };
const ORDER_CHUNK = 25;
const BATCH = 200;
const ROW_CAP = 50_000;
// Verified on PCBS UAT 2026-12-07: the version entity that links a manufactured item to its BOMId.
const VERSIONS_SET = "BillOfMaterialsVersionsV3";
const VERSION_ITEM = "ManufacturedItemNumber";
const VERSION_BOM = "BOMId";
const VERSION_ACTIVE = "IsActive";
// Verified on PCBS UAT 2026-12-21: the resource groups ("Bay" on an item requirement).
const GROUPS_SET = "DimAttributeWrkCtrResourceGroups";
const GROUP_FIELDS = { id: "Value", name: "Name" };

export async function runVisualizeRead(admin: SupabaseClient, tenantId: string, key: D365VisualizeKey, opts: {
  trigger: "manual" | "schedule"; userId: string | null; deadline?: number; hardDeadline?: number; select?: unknown; client?: Pick<import("@/lib/connectors/d365/odata").D365Client, "list">;
}): Promise<PullResult> {
  const counts: RunCounts = { read: 0, created: 0, updated: 0, unchanged: 0, skipped: 0, failed: 0 };
  const issues: string[] = [];
  const stop = (error: string): PullResult => ({ runId: null, counts, issues, error });
  const deadline = opts.deadline ?? Date.now() + RUN_BUDGET_MS;

  if (opts.select && Object.keys(opts.select as object).length) return stop("This read always covers the open production orders; a filtered run is not available.");
  const loaded = await loadD365(admin, tenantId);
  if (!loaded) return stop("Dynamics 365 isn't connected.");
  const { cfg, creds } = loaded;
  if (cfg.product !== "fo") return stop("This read is available for Finance & Operations only.");
  const ec = entityConfig(cfg, key);
  if (!ec?.enabled) return stop("This entity is switched off.");
  const { data: t } = await admin.from("tenants").select("features, is_demo").eq("id", tenantId).maybeSingle();
  const features = (t?.features ?? {}) as TenantFeatures;
  if (t?.is_demo === true) return stop("A demo workspace shows sample data and is not read from an ERP.");
  if (!features.production_visualize || !features.erp_insights) return stop("Visualize production orders isn't enabled for this workspace.");

  if (!Object.values(ec.field_map).every((f) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(f))) return stop("A mapped field name is not a plain F&O field name: correct it under Mapping.");
  const table = TABLE[key];
  const probe = await admin.from(table).select("id", { count: "exact", head: true }).eq("tenant_id", tenantId);
  if (probe.error) return stop(isSchemaPending(probe.error) ? PRODUCTION_VISUALIZE_PENDING : probe.error.message.slice(0, 500));

  // The open orders to read for (not needed for resources).
  let open: string[] = [];
  if (key !== "production_resources") {
    const finished = insightsSettings(cfg).finished_statuses ?? DEFAULT_FINISHED_STATUSES;
    for (let from = 0; ; from += 1000) {
      const { data, error } = await admin.from("erp_production_orders").select("order_ref, status").eq("tenant_id", tenantId).order("id").range(from, from + 999);
      if (error) return stop(isSchemaPending(error) ? "Read the production orders first (Integration middleware)." : error.message.slice(0, 500));
      for (const r of (data ?? []) as { order_ref: string; status: string | null }[]) if (!statusIn(r.status, finished)) open.push(r.order_ref);
      if ((data?.length ?? 0) < 1000) break;
    }
    open = [...new Set(open)];
    // The BOM read is of the ITEM (no per-order BOM entity exists): the keys are the distinct items of the open orders. Each item's BOM is its ACTIVE
    // version (BillOfMaterialsVersionsV3); BOMId is not the item number and one BOMId can serve several items.
    if (key === "production_bom") {
      const items = new Set<string>();
      for (const part of chunk(open, 100)) {
        const { data } = await admin.from("erp_production_orders").select("item_ref").eq("tenant_id", tenantId).in("order_ref", part);
        for (const r of (data ?? []) as { item_ref: string | null }[]) if (r.item_ref) items.add(r.item_ref);
      }
      open = [...items];
    }
    if (!open.length) return stop("No open production order has been read yet. Read the production orders first.");
  }

  const started = await startRun(admin, tenantId, key, "pull", opts.trigger, opts.userId);
  if (started.locked) return stop(ALREADY_RUNNING);
  const runId = started.runId;
  const nowIso = new Date().toISOString();
  let error: string | null = null;
  let complete = true;
  const dropped = new Set<string>();
  const batch: Row[] = [];
  const seen = new Set<string>();
  const bomLines = new Map<string, Row[]>();

  const flush = async () => {
    if (!batch.length) return;
    const rows = batch.splice(0, batch.length);
    const { error: e } = await admin.from(table).upsert(rows, { onConflict: "tenant_id,connection_id,external_id" });
    if (e) throw new Error(`Saving ${table} failed: ${String(e.message ?? e.code ?? "unknown error").slice(0, 300)}`);
    counts.updated += rows.length;
  };
  const take = (raw: Row, map: Record<string, string>) => {
    const base = { tenant_id: tenantId, connection_id: CONNECTOR_ID, run_id: runId, as_of: nowIso };
    const mapped = key === "production_operations" ? mapOperation(raw, map) : key === "production_bom" ? mapBomLine(raw, map) : mapResource(raw, map);
    if (!mapped) { counts.skipped++; return; }
    if (seen.has(mapped.external_id)) { counts.skipped++; return; }
    seen.add(mapped.external_id);
    batch.push({ ...base, ...mapped });
  };

  try {
    const client = opts.client ?? await clientFor(admin, tenantId, cfg, creds, opts.hardDeadline, (u, init) => fetchPublic(u, init));
    const q = foCompanyQuery(cfg);
    const orderField = ec.field_map.order_ref;
    let requests: (string | null)[] = key === "production_resources" ? [null] : chunk(open, ORDER_CHUNK).map((c) => orderNumbersFilter(orderField, c));
    const itemBom = new Map<string, string>();
    if (key === "production_bom") {
      // Step 1: item -> BOMId of its active version. Step 2 (below) reads the lines of those BOMIds.
      for (const part of chunk(open, ORDER_CHUNK)) {
        if (Date.now() > deadline) { complete = false; issues.push("The read ran out of time; the next run starts again from the top."); break; }
        const f = [`(${orderNumbersFilter(VERSION_ITEM, part)})`, q.filter ? `(${q.filter})` : null].filter(Boolean).join(" and ");
        for await (const raw of client.list(VERSIONS_SET, { select: [VERSION_ITEM, VERSION_BOM, VERSION_ACTIVE], filter: f, pageSize: 1000, maxRows: ROW_CAP, extraQuery: q.extraQuery })) {
          counts.read++;
          if (String((raw as Row)[VERSION_ACTIVE] ?? "").trim().toLowerCase() !== "yes") continue;
          const item = String((raw as Row)[VERSION_ITEM] ?? "").trim(), bom = String((raw as Row)[VERSION_BOM] ?? "").trim();
          if (item && bom && !itemBom.has(item)) itemBom.set(item, bom);
        }
      }
      if (!itemBom.size) issues.push("No active BOM version was found for the items of the open orders.");
      requests = chunk([...new Set(itemBom.values())], ORDER_CHUNK).map((c) => orderNumbersFilter(orderField, c));
    }
    for (const filter of requests) {
      if (Date.now() > deadline) { complete = false; issues.push("The read ran out of time; the next run starts again from the top."); break; }
      for (let attempt = 0; ; attempt++) {
        const map = Object.fromEntries(Object.entries(ec.field_map).filter(([, f]) => !dropped.has(f)));
        const parts = [filter ? `(${filter})` : null, q.filter ? `(${q.filter})` : null].filter(Boolean).join(" and ");
        try {
          for await (const raw of client.list(ec.entity_set, { select: [...new Set(Object.values(map))], filter: parts || undefined, pageSize: 1000, maxRows: ROW_CAP, extraQuery: q.extraQuery })) {
            counts.read++;
            if (key === "production_bom") {
              const bid = String((raw as Row)[orderField] ?? "").trim();
              if (bid) bomLines.set(bid, [...(bomLines.get(bid) ?? []), raw as Row]);
              continue;
            }
            take(raw as Row, map);
            if (batch.length >= BATCH) await flush();
          }
          break;
        } catch (e) {
          const prop = missingProperty(e);
          const essential = key === "production_resources" ? ec.field_map.resource_ref : ec.field_map.order_ref;
          if (prop && prop !== essential && attempt < 6 && !dropped.has(prop)) {
            dropped.add(prop);
            issues.push(`F&O does not know the field ${prop}: left out. Correct it under Mapping.`);
            continue;
          }
          throw e;
        }
      }
    }
    if (key === "production_bom") {
      // Step 3: the lines are kept per ITEM (order_ref holds the item number), so a shared BOMId is stored once per item that uses it.
      const map = Object.fromEntries(Object.entries(ec.field_map).filter(([, f]) => !dropped.has(f)));
      for (const [item, bid] of itemBom) {
        for (const raw of bomLines.get(bid) ?? []) {
          take({ ...raw, [orderField]: item }, map);
          if (batch.length >= BATCH) await flush();
        }
      }
    }
    if (key === "production_resources") {
      try {
        for await (const raw of client.list(GROUPS_SET, { select: Object.values(GROUP_FIELDS), filter: q.filter || undefined, pageSize: 1000, maxRows: 5000, extraQuery: q.extraQuery })) {
          counts.read++;
          const g = mapResourceGroup(raw as Row, GROUP_FIELDS);
          if (!g || seen.has(g.external_id)) { counts.skipped++; continue; }
          seen.add(g.external_id);
          batch.push({ tenant_id: tenantId, connection_id: CONNECTOR_ID, run_id: runId, as_of: nowIso, ...g });
        }
      } catch {
        complete = false;
        issues.push("The resource groups (bays) could not be read. The ones read before are kept.");
      }
    }
    await flush();
    // Rows this complete read did not see are gone from the ERP (or the order closed): remove them, tenant-scoped.
    if (complete && runId) await admin.from(table).delete().eq("tenant_id", tenantId).eq("connection_id", CONNECTOR_ID).neq("run_id", runId);
  } catch (e) {
    error = e instanceof Error ? e.message.slice(0, 500) : "The read failed.";
    counts.failed++;
    try { await flush(); } catch { /* the rows read before the failure were already kept */ }
  }
  await finishRun(admin, tenantId, runId, counts, issues, error, error ? null : formatDone(new Date().toISOString()));
  return { runId, counts, issues, error };
}
