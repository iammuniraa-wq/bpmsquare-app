import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { logChange } from "@/lib/changeLog";
import { odataString } from "@/lib/connectors/d365/mapping";
import { CONNECTOR_ID, clientFor, loadD365 } from "@/lib/connectors/d365/server";
import { readItemPushSettings, plainError } from "@/lib/connectors/d365/itemPush/server";
import type { ApprovalEntity, ItemPushConfig } from "@/lib/connectors/d365/itemPush/types";
import { missingProperty } from "@/lib/erpInsights/readback";
import { isMissingSchema, type Failure } from "./server";
import { isFinal, yes, type FoStateRow } from "./foState";

// The read-back of one drawing revision's approval state in Dynamics 365 (is the BOM / route approved and active, and by whom), the "Approve and
// activate" action for a connection that has an approver, and the lock once the revision is final. Reads and the one approval PATCH only; every
// query names the tenant (this runs on the service-role client). Entity sets and field names are the connection's settings (item_push.approval),
// so a wrong one is corrected there, never in code.

export const FO_STATE_MIGRATION = "supabase/migrations/0273_fo_chain.sql";
export const needsFoStateUpdate = (): Failure => ({ status: 503, error: "Approval status is not available yet. A database update is needed (migration 0273). Ask your administrator to apply it.", extra: { needsDatabaseUpdate: true, bundle: FO_STATE_MIGRATION } });

const COLS = "drawing_id, revision_id, item_number, bom_id, bom_approved, bom_active, bom_approved_by, route_id, route_approved, route_active, route_approved_by, req_sent, locked_at, checked_at";

export async function loadFoStates(admin: SupabaseClient, tenantId: string, by: { revisionIds?: readonly string[]; drawingIds?: readonly string[] }): Promise<{ pending: boolean; rows: FoStateRow[] }> {
  let q = admin.from("drawing_fo_state").select(COLS).eq("tenant_id", tenantId);
  if (by.revisionIds) { if (!by.revisionIds.length) return { pending: false, rows: [] }; q = q.in("revision_id", [...by.revisionIds].slice(0, 500)); }
  if (by.drawingIds) { if (!by.drawingIds.length) return { pending: false, rows: [] }; q = q.in("drawing_id", [...by.drawingIds].slice(0, 500)); }
  const { data, error } = await q.limit(2000);
  if (error) return { pending: isMissingSchema(error), rows: [] };
  return { pending: false, rows: (data ?? []) as unknown as FoStateRow[] };
}

/** True once the revision is final in D365. A pending migration or a read error is "not locked": the lock only ever blocks what a row proves. */
export async function revisionLocked(admin: SupabaseClient, tenantId: string, revisionId: string): Promise<boolean> {
  const { rows } = await loadFoStates(admin, tenantId, { revisionIds: [revisionId] });
  return !!rows[0]?.locked_at;
}

// ── Reading F&O ──────────────────────────────────────────────────────────────

type Version = { approved: boolean | null; active: boolean | null; by: string | null; keys: Record<string, unknown>[] };

/** The versions of one BOM or route, with approval fields. A field the environment does not know is dropped and the read retried: the state stays unknown, never an error. */
async function readVersions(client: { get(path: string, query?: Record<string, string | undefined>): Promise<unknown> }, area: string, ent: ApprovalEntity, id: string): Promise<Version | null> {
  const wanted = [...new Set([ent.id_field, ...ent.key_fields, ent.approved, ent.active, ent.approved_by].filter(Boolean))];
  let select = wanted;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = (await client.get(ent.entity_set, { $select: select.join(","), $filter: `dataAreaId eq ${odataString(area)} and ${ent.id_field} eq ${odataString(id)}`, "cross-company": "true" })) as { value?: Record<string, unknown>[] };
      const rows = res.value ?? [];
      if (!rows.length) return null;
      const has = (f: string) => !!f && select.includes(f);
      const flags = (f: string) => (has(f) ? rows.map((r) => yes(r[f])) : []);
      const any = (f: string): boolean | null => { const v = flags(f); return !v.length ? null : v.some((x) => x === true) ? true : v.every((x) => x === null) ? null : false; };
      const by = has(ent.approved_by) ? rows.map((r) => r[ent.approved_by]).find((v) => typeof v === "string" && v.trim()) : null;
      return { approved: any(ent.approved), active: any(ent.active), by: typeof by === "string" ? by.trim() : null, keys: rows };
    } catch (e) {
      const bad = missingProperty(e);
      if (!bad || !select.includes(bad)) throw e;
      select = select.filter((f) => f !== bad);
    }
  }
  return null;
}

type Links = { item: string | null; bom: string | null; route: string | null };

async function linksOf(admin: SupabaseClient, tenantId: string, productId: string): Promise<Links> {
  const { data } = await admin.from("connector_links").select("entity, external_key").eq("tenant_id", tenantId).eq("connector_id", CONNECTOR_ID).eq("object_id", productId).in("entity", ["item_push_item", "item_push_bom", "item_push_route"]);
  const rows = (data ?? []) as { entity: string; external_key: string | null }[];
  const key = (e: string) => rows.find((r) => r.entity === e)?.external_key ?? null;
  return { item: key("item_push_item"), bom: key("item_push_bom"), route: key("item_push_route") };
}

async function sentRequirements(admin: SupabaseClient, tenantId: string, sku: string): Promise<number> {
  const { count, error } = await admin.from("project_item_requirements").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId).eq("sku", sku).eq("status", "sent");
  return error ? 0 : count ?? 0;
}

export type RefreshInput = { drawingId: string; revisionId: string; productId: string; sku: string };
export type RefreshOut = { ok: true; row: FoStateRow; approver: boolean } | ({ ok: false } & Failure);
const fail = (status: number, error: string): { ok: false } & Failure => ({ ok: false, status, error });

/** Reads D365 for this revision's item and keeps the answer. The lock is set the first time the revision is final, and stays. */
export async function refreshFoState(admin: SupabaseClient, tenantId: string, i: RefreshInput): Promise<RefreshOut> {
  const settings = await readItemPushSettings(admin, tenantId);
  if (!settings.ok) return fail(settings.status, settings.headline);
  const conf = settings.resolved;
  const loaded = await loadD365(admin, tenantId);
  if (!loaded || !loaded.cfg.company) return fail(409, "Dynamics 365 is not connected.");
  const { data: t } = await admin.from("tenants").select("is_demo").eq("id", tenantId).maybeSingle();
  if ((t as { is_demo?: boolean } | null)?.is_demo === true) return fail(409, "This is a demo workspace: nothing is read from the ERP.");
  const links = await linksOf(admin, tenantId, i.productId);
  if (!links.bom && !links.route) return fail(409, "Nothing was sent to D365 for this drawing yet.");
  const area = loaded.cfg.company.toLowerCase();
  let bom: Version | null = null;
  let route: Version | null = null;
  try {
    const client = await clientFor(admin, tenantId, loaded.cfg, loaded.creds, Date.now() + 60_000);
    if (links.bom) bom = await readVersions(client, area, conf.approval.bom, links.bom);
    if (links.route) route = await readVersions(client, area, conf.approval.route, links.route);
  } catch (e) {
    return fail(502, plainError(e));
  }
  const sent = await sentRequirements(admin, tenantId, i.sku);
  const prior = (await loadFoStates(admin, tenantId, { revisionIds: [i.revisionId] })).rows[0] ?? null;
  const patch = {
    item_number: links.item, bom_id: links.bom, bom_approved: bom?.approved ?? null, bom_active: bom?.active ?? null, bom_approved_by: bom?.by ?? null,
    route_id: links.route, route_approved: route?.approved ?? null, route_active: route?.active ?? null, route_approved_by: route?.by ?? null, req_sent: sent,
  };
  const now = new Date().toISOString();
  const locked_at = prior?.locked_at ?? (isFinal({ bom_approved: patch.bom_approved, bom_active: patch.bom_active, req_sent: sent }) ? now : null);
  const { error } = await admin.from("drawing_fo_state").upsert({ tenant_id: tenantId, drawing_id: i.drawingId, revision_id: i.revisionId, ...patch, locked_at, checked_at: now }, { onConflict: "tenant_id,revision_id" });
  if (error) return isMissingSchema(error) ? { ok: false, ...needsFoStateUpdate() } : fail(500, "The approval status could not be stored.");
  return { ok: true, row: { drawing_id: i.drawingId, revision_id: i.revisionId, ...patch, locked_at, checked_at: now }, approver: conf.approval.approver.trim() !== "" };
}

// ── Approve and activate ─────────────────────────────────────────────────────

const keyLiteral = (v: unknown): string => (typeof v === "number" || /^\d{4}-\d{2}-\d{2}T[\d:.]+Z?$/.test(String(v)) ? String(v) : odataString(String(v)));
const path = (set: string, area: string, keys: Record<string, unknown>) => `${set}(dataAreaId=${odataString(area)},${Object.entries(keys).map(([k, v]) => `${k}=${keyLiteral(v)}`).join(",")})`;

async function approvePart(client: Awaited<ReturnType<typeof clientFor>>, conf: ItemPushConfig, area: string, ent: ApprovalEntity, headerSet: string, id: string, headerKey: string): Promise<string | null> {
  const as = { [conf.approval.approver_field]: conf.approval.approver.trim() };
  try {
    await client.requestRaw("PATCH", path(headerSet, area, { [headerKey]: id }), { body: { ...as, [ent.approved]: "Yes" }, headers: { "If-Match": "*" } });
    const v = await readVersions(client, area, ent, id);
    for (const row of v?.keys ?? []) {
      const keys: Record<string, unknown> = {};
      for (const k of ent.key_fields) if (row[k] !== undefined && row[k] !== null) keys[k] = row[k];
      if (Object.keys(keys).length !== ent.key_fields.length) return `The version row does not carry its key fields (${ent.key_fields.join(", ")}). Set them under the approval settings.`;
      await client.requestRaw("PATCH", path(ent.entity_set, area, keys), { body: { ...as, [ent.approved]: "Yes", [ent.active]: "Yes" }, headers: { "If-Match": "*" } });
    }
    return null;
  } catch (e) {
    return plainError(e);
  }
}

/** Approve and activate this item's BOM (and route) in D365 as the connection's approver. Refused when no approver is set. Logged on the drawing. */
export async function approveInFo(admin: SupabaseClient, session: SupabaseClient, tenantId: string, actor: { id: string; email: string | null }, drawing: { id: string; drawing_no: string; title: string }, i: RefreshInput): Promise<RefreshOut> {
  const settings = await readItemPushSettings(admin, tenantId);
  if (!settings.ok) return fail(settings.status, settings.headline);
  const conf = settings.resolved;
  if (!conf.approval.approver.trim()) return fail(409, "No approver is set on the connection, so a person approves in D365.");
  const loaded = await loadD365(admin, tenantId);
  if (!loaded || !loaded.cfg.company) return fail(409, "Dynamics 365 is not connected.");
  const links = await linksOf(admin, tenantId, i.productId);
  if (!links.bom && !links.route) return fail(409, "Nothing was sent to D365 for this drawing yet.");
  const area = loaded.cfg.company.toLowerCase();
  const problems: string[] = [];
  try {
    const client = await clientFor(admin, tenantId, loaded.cfg, loaded.creds, Date.now() + 100_000);
    if (links.bom) { const p = await approvePart(client, conf, area, conf.approval.bom, conf.entities.bom_header.entity_set, links.bom, "BOMId"); if (p) problems.push(`BOM ${links.bom}: ${p}`); }
    if (links.route) { const p = await approvePart(client, conf, area, conf.approval.route, conf.entities.route_header.entity_set, links.route, "RouteId"); if (p) problems.push(`Route ${links.route}: ${p}`); }
  } catch (e) {
    return fail(502, plainError(e));
  }
  await logChange(session, { tenantId, objectType: "drawings", objectId: drawing.id, objectLabel: `${drawing.drawing_no} ${drawing.title}`.trim(), action: "update", actorId: actor.id, actorEmail: actor.email,
    changes: [{ field: "Approve and activate in D365", from: null, to: problems.length ? `failed: ${problems.join(" ")}` : `${[links.bom && `BOM ${links.bom}`, links.route && `route ${links.route}`].filter(Boolean).join(" and ")} approved as ${conf.approval.approver.trim()}` }] });
  if (problems.length) return fail(502, problems.join(" "));
  return refreshFoState(admin, tenantId, i);
}
