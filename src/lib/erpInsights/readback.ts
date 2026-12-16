import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { revalidateTag } from "next/cache";
import { fetchPublic } from "@/lib/net/safeHost";
import { logChange } from "@/lib/changeLog";
import { recordConnectorRun } from "@/lib/middleware/messages";
import type { TenantFeatures } from "@/lib/constants";
import { entityConfig } from "@/lib/connectors/d365/catalog";
import { D365DeadlineError, D365Error, type D365Client } from "@/lib/connectors/d365/odata";
import {
  ALREADY_RUNNING, CONNECTOR_ID, RUN_BUDGET_MS, clientFor, finishRun, foCompanyQuery, lastWatermark, loadD365, markStatus, startRun,
  type PullResult, type RunCounts,
} from "@/lib/connectors/d365/server";
import type { D365InsightsKey } from "@/lib/connectors/d365/types";
import {
  READBACK_PENDING, RUN_ROW_CAP, SCOPE_TOO_LARGE, chunk, finishedCutoff, formatDone, formatProgress, insightsSettings, scopeHash, keepProductionOrder, mapProductionOrder,
  isReadbackSchemaPending, mapRequirement, parseWatermark, planRequests, projectOfItem, sinceFilter, type ProductionOrderRow, type RequirementRow,
} from "./pure";
import { writeKpiSnapshots } from "./snapshots";
import { projectItemNumbers } from "./projectItems";

// The D365 read-back (docs/design/pcbs-d365-insights-2026-12-07.md): reads production orders and project item requirements of the linked contract
// projects from Finance & Operations into erp_production_orders / erp_item_requirements. GET only: this file never writes to the ERP.
//
// Guarantees: every query names the tenant; the project ids in a $filter come only from this tenant's contract_projects.erp_id and pass a strict
// pattern; a field the ERP does not have is left out and named in the run's notes (the mapping is data); a read that runs out of time keeps its
// place in the run's watermark and the next run continues; whatever the ERP returned before a failure stays (last good rows).

type Row = Record<string, unknown>;
type Linked = { id: string; erp_id: string; status: string; account_id: string | null };

const TABLE: Record<D365InsightsKey, string> = { production_orders: "erp_production_orders", item_requirements: "erp_item_requirements" };
const STATE_KIND: Record<D365InsightsKey, "production" | "requirements"> = { production_orders: "production", item_requirements: "requirements" };
const BATCH = 200;
const IN_CHUNK = 100;
const TOO_LARGE = new Error(SCOPE_TOO_LARGE);

/** The "update needed" note plus what the database actually said, so the Monitor shows the cause and not only the guess. */
export const pendingMessage = (e: { message?: string } | null | undefined): string => `${READBACK_PENDING} (${String(e?.message ?? "").slice(0, 300)})`;

export const readbackTag = (tenantId: string): string => `erp-insights:${tenantId}`;

/** The property a 400 from F&O says it does not know ("Could not find a property named 'X' on type ..."). */
export function missingProperty(e: unknown): string | null {
  if (!(e instanceof D365Error) || e.status !== 400) return null;
  const m = /property (?:named )?'([A-Za-z_][A-Za-z0-9_]*)'/i.exec(e.message);
  return m?.[1] ?? null;
}

export type ReadbackPlan = { select: string[]; essential: string[] };

/** The F&O fields a read asks for, and the ones without which it cannot work. */
export function fieldsToRead(key: D365InsightsKey, ec: { field_map: Record<string, string>; modified_field?: string }, withModified: boolean): ReadbackPlan {
  const map = ec.field_map;
  const select = [...new Set([...Object.values(map), ...(withModified && ec.modified_field ? [ec.modified_field] : [])])];
  const essential = key === "production_orders" ? [map.order_ref].filter(Boolean) : [map.project_ref, map.item_ref].filter(Boolean);
  return { select, essential };
}

async function liveLinkedProjects(admin: SupabaseClient, tenantId: string): Promise<Linked[]> {
  const { data } = await admin.from("contract_projects").select("id, erp_id, status, account_id").eq("tenant_id", tenantId).not("erp_id", "is", null).limit(2000);
  return ((data ?? []) as { id: string; erp_id: string; status: string; account_id: string | null }[])
    .filter((r) => typeof r.erp_id === "string" && r.erp_id.trim() !== "")
    .map((r) => ({ id: r.id, erp_id: r.erp_id.trim(), status: r.status, account_id: r.account_id }));
}

/**
 * The tables are a read-only copy of ERP data, so rows that fell out of scope are simply removed: rows of a closed contract project, and rows
 * whose project ref is no longer a linked live project. Every delete names the tenant. Rows with no project at all are left (nothing says they are old).
 */
export async function pruneOutOfScope(admin: SupabaseClient, tenantId: string, table: string, closedProjectIds: string[], liveRefs: ReadonlySet<string>): Promise<void> {
  for (const part of chunk(closedProjectIds, IN_CHUNK)) await admin.from(table).delete().eq("tenant_id", tenantId).in("project_id", part);
  const stale = new Set<string>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await admin.from(table).select("project_ref").eq("tenant_id", tenantId).not("project_ref", "is", null).order("id").range(from, from + 999);
    if (error) return;
    for (const r of (data ?? []) as { project_ref: string | null }[]) if (r.project_ref && !liveRefs.has(r.project_ref)) stale.add(r.project_ref);
    if ((data?.length ?? 0) < 1000) break;
  }
  for (const part of chunk([...stale], IN_CHUNK)) await admin.from(table).delete().eq("tenant_id", tenantId).in("project_ref", part);
}

async function namesFor(admin: SupabaseClient, tenantId: string, table: "accounts" | "products", col: "id" | "sku", values: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const part of chunk([...new Set(values.filter(Boolean))], IN_CHUNK)) {
    const { data } = await admin.from(table).select(`${col}, name`).eq("tenant_id", tenantId).in(col, part);
    for (const r of (data ?? []) as Row[]) if (typeof r[col] === "string" && typeof r.name === "string") out.set(r[col] as string, r.name);
  }
  return out;
}

async function existingIds(admin: SupabaseClient, tenantId: string, table: string, ids: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  for (const part of chunk(ids, IN_CHUNK)) {
    const { data } = await admin.from(table).select("external_id").eq("tenant_id", tenantId).eq("connection_id", CONNECTOR_ID).in("external_id", part);
    for (const r of (data ?? []) as Row[]) out.add(String(r.external_id));
  }
  return out;
}

/** The project states a read leaves behind (migration 0262): one row per project and kind. Only the projects this read covered. */
async function writeStates(admin: SupabaseClient, tenantId: string, kind: "production" | "requirements", table: string, projects: Linked[], ok: boolean, nowIso: string): Promise<void> {
  const rows: Row[] = [];
  for (const p of projects.slice(0, 300)) {
    const base: Row = { tenant_id: tenantId, project_id: p.id, kind, linked: true, updated_at: nowIso, last_status: ok ? "ok" : "failed" };
    if (ok) {
      const { count } = await admin.from(table).select("id", { count: "exact", head: true }).eq("tenant_id", tenantId).eq("project_id", p.id);
      rows.push({ ...base, last_ok_at: nowIso, row_count: count ?? 0 });
    } else rows.push(base);
  }
  if (rows.length) await admin.from("project_erp_state").upsert(rows, { onConflict: "project_id,kind" });
}

export type ReadbackOpts = {
  trigger: "manual" | "schedule"; userId: string | null; full?: boolean; deadline?: number; hardDeadline?: number; maxRows?: number; select?: unknown;
  /** Tests: a client in place of the real one. */
  client?: Pick<D365Client, "list">;
  now?: () => Date;
};

export async function runReadback(admin: SupabaseClient, tenantId: string, key: D365InsightsKey, opts: ReadbackOpts): Promise<PullResult> {
  const counts: RunCounts = { read: 0, created: 0, updated: 0, unchanged: 0, skipped: 0, failed: 0 };
  const issues: string[] = [];
  const stop = (error: string): PullResult => ({ runId: null, counts, issues, error });
  const now = opts.now ?? (() => new Date());
  const deadline = opts.deadline ?? Date.now() + RUN_BUDGET_MS;
  const rowCap = opts.maxRows ?? RUN_ROW_CAP;

  if (opts.select && Object.keys(opts.select as object).length) return stop("The read-back always reads all linked projects; a filtered run is not available.");
  const loaded = await loadD365(admin, tenantId);
  if (!loaded) return stop("Dynamics 365 isn't connected.");
  const { cfg, creds } = loaded;
  if (cfg.product !== "fo") return stop("The production read-back is available for Finance & Operations only.");
  const ec = entityConfig(cfg, key);
  if (!ec?.enabled) return stop("This entity is switched off.");
  const { data: t } = await admin.from("tenants").select("features, config, is_demo").eq("id", tenantId).maybeSingle();
  const features = (t?.features ?? {}) as TenantFeatures;
  // A demo workspace never reads an ERP: it shows a seeded snapshot labelled Sample (scripts/seed-erp-insights-demo.sql).
  if (t?.is_demo === true) return stop("A demo workspace shows sample production data and is not read from an ERP.");
  if (!features.erp_insights || !features.contract_projects) return stop("D365 insights isn't enabled for this workspace.");

  const table = TABLE[key];
  const settings = insightsSettings(cfg);
  const projects = await liveLinkedProjects(admin, tenantId);
  // Both reads cover only the linked projects that are not closed: finished projects are never read, and what was read of them earlier is removed below.
  const covered = projects.filter((p) => p.status !== "closed");
  const scope = scopeHash(covered.map((p) => p.erp_id));
  const itemProject = key === "production_orders" ? await projectItemNumbers(admin, tenantId, covered.map((p) => p.id)) : new Map<string, string>();
  const planned = planRequests({ key, ec, projectIds: covered.map((p) => p.erp_id), separator: settings.item_separator, openFilter: settings.open_filter, items: [...itemProject.keys()] });
  if (planned.problem) return stop(planned.problem);
  if (!planned.requests.length) return stop("No contract project has a Finance & Operations project id yet. Add it on the project, then run again.");

  // Where this read starts: a finished earlier read (incremental, if the entity has a modified field), an unfinished one (continue), or the top.
  // A stored position belongs to the project list it was made for; when the list has changed (a project closed or added) the read starts again from the top.
  const stored = parseWatermark(opts.full ? null : await lastWatermark(admin, tenantId, key));
  const stale = (stored.kind === "progress" && stored.progress.scope !== scope) || (stored.kind === "done" && stored.scope !== scope);
  const mark = stale ? parseWatermark(null) : stored;
  const startedAt = now();
  const passStart = mark.kind === "progress" ? mark.progress.passStart : startedAt.toISOString();
  const since = mark.kind === "progress" ? mark.progress.since
    : mark.kind === "done" && ec.modified_field ? new Date(Date.parse(mark.at) - 10 * 60_000).toISOString().replace(/\.\d{3}Z$/, "Z") : null;
  let reqIndex = mark.kind === "progress" ? Math.min(mark.progress.req, planned.requests.length) : 0;
  // Where inside the request the read stopped: how many rows of it were already read (a number kept in the watermark's last field; F&O cannot compare strings, so no id keyset). An older id there restarts the request.
  let skip = mark.kind === "progress" && /^\d+$/.test(mark.progress.last ?? "") ? Number(mark.progress.last) : 0;
  let readInReq = skip;

  await pruneOutOfScope(admin, tenantId, table, projects.filter((p) => p.status === "closed").map((p) => p.id), new Set(covered.map((p) => p.erp_id))).catch(() => undefined);

  const { count: existingCount, error: probe } = await admin.from(table).select("id", { count: "exact", head: true }).eq("tenant_id", tenantId);
  if (probe) return stop(isReadbackSchemaPending(probe) ? pendingMessage(probe) : probe.message.slice(0, 500));
  let total = existingCount ?? 0;

  const started = await startRun(admin, tenantId, key, "pull", opts.trigger, opts.userId);
  if (started.locked) return stop(ALREADY_RUNNING);
  const runId = started.runId;
  const mw = features.integration_middleware === true;
  const startedMs = Date.now();
  const capture = (t?.config as { integration_middleware?: { payload_capture?: boolean } } | null)?.integration_middleware?.payload_capture === true;
  const note = (error: string | null) => (mw ? recordConnectorRun(admin, tenantId, { runId, entity: key, direction: "pull", trigger: opts.trigger, counts: { ...counts }, issues, error, startedAtMs: startedMs, entitySet: ec.entity_set, capture, selection: null, scope: null }) : Promise.resolve());

  const byErp = new Map(covered.map((p) => [p.erp_id, p]));
  const byId = new Map(covered.map((p) => [p.id, p]));
  const liveRefs = new Set(covered.map((p) => p.erp_id));
  const accountNames = await namesFor(admin, tenantId, "accounts", "id", covered.map((p) => p.account_id ?? ""));
  const cutoff = finishedCutoff(startedAt, settings.finished_months);
  const dropped = new Set<string>();
  let watermark: string | null = null;
  let error: string | null = null;
  let finishedAll = false;
  let keptThisRun = 0;
  const batch: Row[] = [];
  const seenKeys = new Set<string>();

  const flush = async () => {
    if (!batch.length) return;
    const rows = batch.splice(0, batch.length);
    const ids = rows.map((r) => String(r.external_id));
    const had = await existingIds(admin, tenantId, table, ids);
    const fresh = ids.filter((i) => !had.has(i)).length;
    if (total + fresh > settings.max_rows) throw TOO_LARGE;
    const { error: e } = await admin.from(table).upsert(rows, { onConflict: "tenant_id,connection_id,external_id" });
    if (e) throw isReadbackSchemaPending(e) ? e : new Error(`Saving ${table} failed: ${String(e.message ?? e.code ?? "unknown error").slice(0, 400)}`);
    counts.created += fresh;
    counts.updated += ids.length - fresh;
    total += fresh;
  };

  const resolveProject = (ref: string | null, item: string | null): Linked | null => {
    const direct = ref ? byErp.get(ref) : undefined;
    if (direct) return direct;
    const made = item ? byId.get(itemProject.get(item) ?? "") : undefined;
    if (made) return made;
    const viaItem = projectOfItem(item, [...byErp.keys()], settings.item_separator);
    return viaItem ? byErp.get(viaItem) ?? null : null;
  };

  try {
    const client = opts.client ?? await clientFor(admin, tenantId, cfg, creds, opts.hardDeadline, (u, init) => fetchPublic(u, init));
    const q = foCompanyQuery(cfg);
    for (; reqIndex < planned.requests.length; reqIndex++) {
      const req = planned.requests[reqIndex];
      const ordered = /^[A-Za-z_][A-Za-z0-9_]*$/.test(ec.id_field);
      const startSkip = skip;
      let attempt = 0;
      for (;;) {
        const modifiedOn = !!ec.modified_field && !dropped.has(ec.modified_field) && !!since;
        const fieldPlan = fieldsToRead(key, { field_map: Object.fromEntries(Object.entries(ec.field_map).filter(([, f]) => !dropped.has(f))), modified_field: ec.modified_field }, modifiedOn);
        readInReq = startSkip;
        const parts = [`(${req.filter})`, q.filter ? `(${q.filter})` : null, modifiedOn ? sinceFilter(ec.modified_field, since) : null].filter(Boolean).join(" and ");
        try {
          for await (const raw of client.list(ec.entity_set, {
            select: fieldPlan.select, filter: parts, orderby: ordered ? `${ec.id_field} asc` : undefined, skip: ordered ? startSkip : undefined, pageSize: 1000, maxRows: rowCap * 2, extraQuery: q.extraQuery,
          })) {
            counts.read++;
            readInReq++;
            const map = Object.fromEntries(Object.entries(ec.field_map).filter(([, f]) => !dropped.has(f)));
            const rowBase = { tenant_id: tenantId, connection_id: CONNECTOR_ID, run_id: runId, as_of: now().toISOString() };
            if (key === "production_orders") {
              const o = mapProductionOrder(raw as Row, map);
              if (!o) { counts.skipped++; continue; }
              const p = resolveProject(o.project_ref, o.item_ref);
              const withProject: ProductionOrderRow = { ...o, project_ref: o.project_ref ?? p?.erp_id ?? null };
              if (!keepProductionOrder(withProject, { finished: settings.finished_statuses, liveProjectRefs: liveRefs, cutoff })) { counts.skipped++; continue; }
              if (seenKeys.has(o.external_id)) { counts.skipped++; continue; }
              seenKeys.add(o.external_id);
              batch.push({ ...rowBase, ...withProject, project_id: p?.id ?? null });
            } else {
              const r = mapRequirement(raw as Row, map);
              if (!r) { counts.skipped++; continue; }
              if (seenKeys.has(r.external_id)) { counts.skipped++; issues.length < 25 && !issues.some((i) => i.startsWith("Repeated")) && issues.push("Repeated requirement keys were read once: map a line field (line_ref) to tell them apart."); continue; }
              seenKeys.add(r.external_id);
              const p = resolveProject(r.project_ref, r.item_ref);
              const row: RequirementRow = r;
              batch.push({ ...rowBase, ...row, project_id: p?.id ?? null, customer_name: p?.account_id ? accountNames.get(p.account_id) ?? null : null });
            }
            keptThisRun++;
            if (batch.length >= BATCH) await flush();
            if (keptThisRun >= rowCap || Date.now() > deadline) { await flush(); watermark = formatProgress({ since, passStart, req: reqIndex, last: ordered ? String(readInReq) : null, scope }); throw new D365DeadlineError(); }
          }
          break;
        } catch (e) {
          if (e instanceof D365DeadlineError) throw e;
          const prop = missingProperty(e);
          if (!prop || attempt++ >= 6) throw e;
          const mapped = Object.entries(ec.field_map).find(([, f]) => f === prop)?.[0];
          if (fieldPlan.essential.includes(prop)) throw new D365Error(`Finance & Operations has no field "${prop}" on ${ec.entity_set}. Correct the mapping (${mapped ?? "field"}), then run again.`, 400);
          dropped.add(prop);
          issues.push(`Field "${prop}"${mapped ? ` (${mapped})` : ""} does not exist in ${ec.entity_set} and was left out.`);
        }
      }
      skip = 0;
      readInReq = 0;
    }
    await flush();
    finishedAll = true;
  } catch (e) {
    if (e instanceof D365DeadlineError) {
      await flush().catch(() => undefined);
      watermark ??= formatProgress({ since, passStart, req: reqIndex, last: /^[A-Za-z_][A-Za-z0-9_]*$/.test(ec.id_field) ? String(readInReq) : null, scope });
    } else if (e === TOO_LARGE) {
      error = SCOPE_TOO_LARGE;
      await flush().catch(() => undefined);
    } else if (isReadbackSchemaPending(e)) {
      error = pendingMessage(e as { message?: string });
    } else {
      error = ((e as Error).message ?? "The read failed.").slice(0, 500);
      counts.failed++;
      await markStatus(admin, tenantId, !(e instanceof D365Error && (e.status === 401 || e.status === 403)), error);
      await flush().catch(() => undefined);
    }
  }

  const doneAt = now().toISOString();
  if (finishedAll) {
    watermark = formatDone(passStart, scope);
    // A complete read from the top: whatever it did not see again is gone from the ERP or is older history than the keep rule. An incremental read never prunes.
    if (!since && counts.read > 0) await admin.from(table).delete().eq("tenant_id", tenantId).eq("connection_id", CONNECTOR_ID).lt("as_of", passStart);
  }
  if (finishedAll || error) await writeStates(admin, tenantId, STATE_KIND[key], table, covered, finishedAll, doneAt).catch(() => undefined);
  if (finishedAll && key === "production_orders") await writeKpiSnapshots(admin, tenantId, { finished: settings.finished_statuses, now: now() }).catch(() => undefined);
  await finishRun(admin, tenantId, runId, counts, issues, error, error ? null : watermark);
  await note(error);
  if (runId && !error) {
    await logChange(admin, { tenantId, objectType: "erp_readback", objectId: runId, objectLabel: key === "production_orders" ? "D365 production orders" : "D365 item requirements", action: "update", actorId: opts.userId, changes: [{ field: "rows read", from: null, to: counts.read }, { field: "rows kept", from: null, to: counts.created + counts.updated }] });
  }
  try { revalidateTag(readbackTag(tenantId), "max"); } catch { /* outside a request: nothing cached to refresh */ }
  return { runId, counts, issues, error };
}
