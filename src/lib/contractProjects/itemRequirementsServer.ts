import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { logChange } from "@/lib/changeLog";
import { odataString } from "@/lib/connectors/d365/mapping";
import { clientFor, loadD365 } from "@/lib/connectors/d365/server";
import { itemNumberOf, renderBody } from "@/lib/connectors/d365/itemPush/bodies";
import { itemPrefix } from "@/lib/connectors/d365/itemPush/config";
import { plainError, readItemPushSettings } from "@/lib/connectors/d365/itemPush/server";
import { refreshFoState } from "@/lib/drawings/foStateServer";
import { isMissingSchema } from "@/lib/tender/server";
import { readAllPages } from "@/lib/pagedRead";
import { lineMissing, requirementHold, requirementVars, tableBaySent, type RequirementLine } from "./itemRequirements";

// Item requirements of a contract project: the lines a person keeps (item, quantity, plan date, Table, Bay), the send to D365's project item
// requirement, and the read-back of its state. Every query names the tenant (service-role client); the project comes from the caller's workspace
// and its D365 number is the project's erp_id, set by the D365 project link. Nothing here changes a requirement D365 already holds.

export const REQUIREMENTS_MIGRATION = "supabase/migrations/0273_fo_chain.sql";
export type Failure = { ok: false; status: number; error: string };
const fail = (status: number, error: string): Failure => ({ ok: false, status, error });
const COLS = "id, project_id, sku, qty, unit, plan_date, table_ref, bay_ref, status, fo_key, fo_state, fo_state_at, message, sent_at, drawing_id, revision_id";
const COLS_PLAN = `${COLS}, from_plan`;
const cast = (rows: unknown): RequirementLine[] => ((rows ?? []) as Record<string, unknown>[]).map((r) => ({ ...(r as unknown as RequirementLine), qty: Number(r.qty) }));

export async function listRequirements(admin: SupabaseClient, tenantId: string, projectId: string): Promise<{ pending: boolean; lines: RequirementLine[]; /** 0288 is applied: lines can be written from the production plan. */ planReady: boolean }> {
  const read = (cols: string) => readAllPages<Record<string, unknown>>((lo, hi) => admin.from("project_item_requirements").select(cols).eq("tenant_id", tenantId).eq("project_id", projectId)
    .order("sku", { ascending: true }).order("plan_date", { ascending: true, nullsFirst: false }).order("created_at", { ascending: true }).order("id").range(lo, hi) as never);
  const first = await read(COLS_PLAN);
  if (!first.error) return { pending: false, lines: cast(first.data), planReady: true };
  if (!isMissingSchema(first.error)) return { pending: false, lines: [], planReady: false };
  const { data, error } = await read(COLS);
  if (error) return { pending: isMissingSchema(error), lines: [], planReady: false };
  return { pending: false, lines: cast(data), planReady: false };
}

/** One draft line per released element item of the project that has none yet: quantity = its pieces, unit = the product's. Returns how many were added. */
export async function addItemLines(admin: SupabaseClient, tenantId: string, projectId: string, userId: string): Promise<{ ok: true; added: number } | Failure> {
  const { data: made, error } = await admin.from("element_items").select("product_id, sku, pieces, drawing_id, revision_id").eq("tenant_id", tenantId).eq("project_id", projectId).limit(1000);
  if (error) return isMissingSchema(error) ? fail(409, "No item was made from this project's drawings yet.") : fail(500, "The items could not be read.");
  const items = (made ?? []) as { product_id: string; sku: string; pieces: number | null; drawing_id: string | null; revision_id: string | null }[];
  if (!items.length) return fail(409, "No item was made from this project's drawings yet.");
  const have = new Set((await listRequirements(admin, tenantId, projectId)).lines.map((l) => l.sku));
  const fresh = items.filter((i) => !have.has(i.sku));
  if (!fresh.length) return { ok: true, added: 0 };
  const uom = new Map<string, string | null>();
  const { data: prods } = await admin.from("products").select("id, uom").eq("tenant_id", tenantId).in("id", fresh.map((i) => i.product_id));
  for (const p of (prods ?? []) as { id: string; uom: string | null }[]) uom.set(p.id, p.uom);
  const { error: insErr } = await admin.from("project_item_requirements").insert(fresh.map((i) => ({
    tenant_id: tenantId, project_id: projectId, product_id: i.product_id, drawing_id: i.drawing_id, revision_id: i.revision_id, sku: i.sku,
    qty: Number(i.pieces) > 0 ? Number(i.pieces) : 1, unit: uom.get(i.product_id) ?? null, created_by: userId,
  })));
  if (insErr) return isMissingSchema(insErr) ? fail(503, "Item requirements need a database update (migration 0273).") : fail(500, "The lines could not be added.");
  return { ok: true, added: fresh.length };
}

/**
 * The item that was just pushed becomes a requirement line of the project by itself (the project flow). A line that is still here takes the new
 * piece count; one that reached D365 is left alone, and so is an item a person split over several lines. Returns what happened, in a word.
 */
export async function requirementAfterPush(admin: SupabaseClient, tenantId: string, projectId: string, userId: string, i: { sku: string; drawingId: string; revisionId: string }): Promise<"added" | "updated" | "kept" | "none"> {
  const { data: made } = await admin.from("element_items").select("product_id, pieces").eq("tenant_id", tenantId).eq("sku", i.sku).eq("drawing_id", i.drawingId).maybeSingle();
  const item = made as { product_id: string; pieces: number | null } | null;
  if (!item) return "none";
  const { pending, lines } = await listRequirements(admin, tenantId, projectId);
  if (pending) return "none";
  const have = lines.filter((l) => l.sku === i.sku);
  const qty = Number(item.pieces) > 0 ? Number(item.pieces) : 1;
  // Lines the production plan wrote: the difference goes on one open line, and the next look at the plan divides it again.
  if (have.some((l) => l.from_plan)) {
    const open = have.filter((l) => l.status !== "sent"), users = open.filter((l) => !l.from_plan), on = users[0] ?? open[0];
    const next = on ? on.qty + qty - have.reduce((a, l) => a + l.qty, 0) : 0;
    if (users.length > 1 || !on || next <= 0 || next === on.qty) return "kept";
    const { error } = await admin.from("project_item_requirements").update({ qty: next, updated_at: new Date().toISOString() }).eq("id", on.id).eq("tenant_id", tenantId).eq("project_id", projectId).neq("status", "sent");
    return error ? "none" : "updated";
  }
  if (have.length > 1 || have[0]?.status === "sent") return "kept";
  if (have.length === 1) {
    const { error } = await admin.from("project_item_requirements").update({ qty, drawing_id: i.drawingId, revision_id: i.revisionId, status: "draft", message: null, updated_at: new Date().toISOString() }).eq("id", have[0].id).eq("tenant_id", tenantId).eq("project_id", projectId).neq("status", "sent");
    return error ? "none" : "updated";
  }
  const { data: prod } = await admin.from("products").select("uom").eq("id", item.product_id).eq("tenant_id", tenantId).maybeSingle();
  const { error } = await admin.from("project_item_requirements").insert({
    tenant_id: tenantId, project_id: projectId, product_id: item.product_id, drawing_id: i.drawingId, revision_id: i.revisionId, sku: i.sku, qty, unit: (prod as { uom: string | null } | null)?.uom ?? null, created_by: userId,
  });
  return error ? "none" : "added";
}

const FROM_PLAN = "This line comes from the production plan. Change it there.";

async function lineOf(admin: SupabaseClient, tenantId: string, projectId: string, id: string): Promise<RequirementLine | null> {
  const read = (cols: string) => admin.from("project_item_requirements").select(cols).eq("tenant_id", tenantId).eq("project_id", projectId).eq("id", id).maybeSingle();
  const first = await read(COLS_PLAN);
  const { data } = isMissingSchema(first.error) ? await read(COLS) : first;
  return data ? cast([data])[0] : null;
}

export async function updateLine(admin: SupabaseClient, tenantId: string, projectId: string, id: string, patch: Record<string, unknown>): Promise<{ ok: true } | Failure> {
  const line = await lineOf(admin, tenantId, projectId, id);
  if (!line) return fail(404, "That line was not found.");
  if (line.status === "sent") return fail(409, "A sent line is not changed from here. Change it in D365.");
  if (line.from_plan) return fail(409, FROM_PLAN);
  const { error } = await admin.from("project_item_requirements").update({ ...patch, status: "draft", message: null, updated_at: new Date().toISOString() }).eq("id", id).eq("tenant_id", tenantId).eq("project_id", projectId);
  if (error) return error.code === "23505" ? fail(409, "A line with that item, Table, Bay and day is already there.") : fail(500, "The line could not be saved.");
  return { ok: true };
}

export async function removeLine(admin: SupabaseClient, tenantId: string, projectId: string, id: string): Promise<{ ok: true } | Failure> {
  const line = await lineOf(admin, tenantId, projectId, id);
  if (!line) return fail(404, "That line was not found.");
  if (line.status === "sent") return fail(409, "A sent line cannot be removed here. It is in D365.");
  if (line.from_plan) return fail(409, FROM_PLAN);
  const { error } = await admin.from("project_item_requirements").delete().eq("id", id).eq("tenant_id", tenantId).eq("project_id", projectId);
  return error ? fail(500, "The line could not be removed.") : { ok: true };
}

// ── D365 ─────────────────────────────────────────────────────────────────────

export type SendOutcome = { id: string; sku: string; status: "sent" | "exists" | "failed" | "skipped"; message?: string };

async function connection(admin: SupabaseClient, tenantId: string, projectId: string) {
  const { data: p } = await admin.from("contract_projects").select("id, ref, name, erp_id").eq("id", projectId).eq("tenant_id", tenantId).maybeSingle();
  const proj = p as { id: string; ref: string | null; name: string; erp_id: string | null } | null;
  if (!proj) return fail(404, "Project not found.");
  if (!proj.erp_id?.trim()) return fail(409, "Link this project to its D365 project first.");
  const settings = await readItemPushSettings(admin, tenantId);
  if (!settings.ok) return fail(settings.status, settings.headline);
  const loaded = await loadD365(admin, tenantId);
  if (!loaded || !loaded.cfg.company) return fail(409, "Dynamics 365 is not connected.");
  const { data: t } = await admin.from("tenants").select("is_demo").eq("id", tenantId).maybeSingle();
  if ((t as { is_demo?: boolean } | null)?.is_demo === true) return fail(409, "This is a demo workspace: nothing is sent to the ERP.");
  return { ok: true as const, proj, erpId: proj.erp_id.trim(), conf: settings.resolved, prefix: settings.prefix, cfg: loaded.cfg, creds: loaded.creds, area: loaded.cfg.company.toLowerCase() };
}

/** Sends the draft or failed lines named (all of them when none is named). A line D365 already holds for that project and item is linked, not written again. */
export async function sendLines(admin: SupabaseClient, session: SupabaseClient, tenantId: string, projectId: string, actor: { id: string; email: string | null }, ids: readonly string[] | null): Promise<{ ok: true; outcomes: SendOutcome[]; table_bay: { table: boolean; bay: boolean } } | Failure> {
  const c = await connection(admin, tenantId, projectId);
  if (!c.ok) return c;
  const hold = requirementHold(c.conf);
  if (hold) return fail(409, hold);
  const all = (await listRequirements(admin, tenantId, projectId)).lines;
  const todo = all.filter((l) => l.status !== "sent" && (!ids || ids.includes(l.id)));
  if (!todo.length) return fail(409, "There is nothing to send.");
  const E = c.conf.entities.item_requirement;
  const keyField = c.conf.requirement_key_field;
  const outcomes: SendOutcome[] = [];
  let client;
  try { client = await clientFor(admin, tenantId, c.cfg, c.creds, Date.now() + 100_000); } catch (e) { return fail(502, plainError(e)); }
  const now = () => new Date().toISOString();
  const mark = (l: RequirementLine, patch: Record<string, unknown>) => admin.from("project_item_requirements").update({ ...patch, updated_at: now() }).eq("id", l.id).eq("tenant_id", tenantId).in("status", ["draft", "failed"]);
  // Where the connection names the field for Table, a line D365 already holds is only the same one when it stands on the same table.
  const tableField = Object.entries(E.field_map).find(([, t]) => t.trim() === "{table}")?.[0];
  for (const l of todo) {
    const missing = lineMissing(l, c.conf.requirement_needs);
    if (missing) { outcomes.push({ id: l.id, sku: l.sku, status: "skipped", message: missing }); continue; }
    const itemNumber = itemNumberOf(l.sku, c.prefix);
    try {
      const have = (await client.get("ReleasedProductsV2", { $select: "ItemNumber", $filter: `dataAreaId eq ${odataString(c.area)} and ItemNumber eq ${odataString(itemNumber)}`, "cross-company": "true" })) as { value?: unknown[] };
      if (!have.value?.length) {
        const message = `${itemNumber} is not in D365 yet. Send the drawing's item first.`;
        await mark(l, { status: "failed", message });
        outcomes.push({ id: l.id, sku: l.sku, status: "failed", message });
        continue;
      }
      const siblingSent = all.some((x) => x.sku === l.sku && x.id !== l.id && x.status === "sent");
      let key: string | null = null;
      let existed = false;
      if (!siblingSent) {
        const found = (await client.get(E.entity_set, { $select: [...new Set(["ProjectId", "ItemId", keyField])].join(","), $filter: `dataAreaId eq ${odataString(c.area)} and ProjectId eq ${odataString(c.erpId)} and ItemId eq ${odataString(itemNumber)}${tableField && l.table_ref ? ` and ${tableField} eq ${odataString(l.table_ref)}` : ""}`, $top: "1", "cross-company": "true" })) as { value?: Record<string, unknown>[] };
        const row = found.value?.[0];
        if (row) { existed = true; key = typeof row[keyField] === "string" ? (row[keyField] as string) : `${c.erpId}|${itemNumber}`; }
      }
      if (!existed) {
        const body = renderBody(E, requirementVars({ projectErpId: c.erpId, itemNumber, qty: l.qty, unit: l.unit, planDate: l.plan_date, table: l.table_ref, bay: l.bay_ref }), c.area);
        const made = await client.create(E.entity_set, body);
        key = typeof made.row[keyField] === "string" ? (made.row[keyField] as string) : `${c.erpId}|${itemNumber}`;
      }
      await mark(l, { status: "sent", fo_key: key, message: existed ? "Already in D365: left as it is." : null, sent_at: now(), sent_by: actor.id });
      outcomes.push({ id: l.id, sku: l.sku, status: existed ? "exists" : "sent" });
    } catch (e) {
      const message = plainError(e);
      await mark(l, { status: "failed", message });
      outcomes.push({ id: l.id, sku: l.sku, status: "failed", message });
    }
  }
  const done = outcomes.filter((o) => o.status === "sent" || o.status === "exists");
  if (done.length) {
    await logChange(session, { tenantId, objectType: "contract_projects", objectId: projectId, objectLabel: `${c.proj.ref ?? ""} ${c.proj.name}`.trim(), action: "update", actorId: actor.id, actorEmail: actor.email,
      changes: [{ field: "Item requirements sent to D365", from: null, to: done.map((o) => o.sku).slice(0, 6).join(", ") + (done.length > 6 ? ` and ${done.length - 6} more` : "") }] });
    await relock(admin, tenantId, projectId, done.map((o) => o.id));
  }
  return { ok: true, outcomes, table_bay: tableBaySent(c.conf) };
}

/** A requirement just sent may make a drawing revision final: read its approval state again so the lock is set. Best effort, never a failure of the send. */
async function relock(admin: SupabaseClient, tenantId: string, projectId: string, ids: readonly string[]): Promise<void> {
  const { data } = await admin.from("project_item_requirements").select("sku, product_id, drawing_id, revision_id").eq("tenant_id", tenantId).eq("project_id", projectId).in("id", [...ids]);
  const seen = new Set<string>();
  for (const r of (data ?? []) as { sku: string; product_id: string | null; drawing_id: string | null; revision_id: string | null }[]) {
    if (!r.product_id || !r.drawing_id || !r.revision_id || seen.has(r.revision_id)) continue;
    seen.add(r.revision_id);
    await refreshFoState(admin, tenantId, { drawingId: r.drawing_id, revisionId: r.revision_id, productId: r.product_id, sku: r.sku }).catch(() => null);
  }
}

/** Reads each sent line back from D365 (its quantity and date) and the production order the read-back found for it. */
export async function refreshLines(admin: SupabaseClient, tenantId: string, projectId: string, ids: readonly string[] | null): Promise<{ ok: true; refreshed: number } | Failure> {
  const c = await connection(admin, tenantId, projectId);
  if (!c.ok) return c;
  const sent = (await listRequirements(admin, tenantId, projectId)).lines.filter((l) => l.status === "sent" && (!ids || ids.includes(l.id)));
  if (!sent.length) return { ok: true, refreshed: 0 };
  const E = c.conf.entities.item_requirement;
  let client;
  try { client = await clientFor(admin, tenantId, c.cfg, c.creds, Date.now() + 80_000); } catch (e) { return fail(502, plainError(e)); }
  let refreshed = 0;
  for (const l of sent) {
    const itemNumber = itemNumberOf(l.sku, c.prefix);
    try {
      const res = (await client.get(E.entity_set, { $filter: `dataAreaId eq ${odataString(c.area)} and ProjectId eq ${odataString(c.erpId)} and ItemId eq ${odataString(itemNumber)}`, $top: "1", "cross-company": "true" })) as { value?: Record<string, unknown>[] };
      const row = res.value?.[0];
      let text = "Not found in D365.";
      if (row) {
        const qty = row[Object.entries(E.field_map).find(([, t]) => t.trim() === "{qty}")?.[0] ?? "QuantityOrdered"];
        const { data: po } = await admin.from("erp_item_requirements").select("production_order_ref").eq("tenant_id", tenantId).eq("project_ref", c.erpId).eq("item_ref", itemNumber).not("production_order_ref", "is", null).limit(1);
        const order = ((po ?? []) as { production_order_ref: string | null }[])[0]?.production_order_ref;
        text = `In D365${typeof qty === "number" ? `: ${qty} ordered` : ""}${order ? `, production order ${order}` : ", no production order yet"}.`;
      }
      await admin.from("project_item_requirements").update({ fo_state: text, fo_state_at: new Date().toISOString() }).eq("id", l.id).eq("tenant_id", tenantId);
      refreshed++;
    } catch (e) {
      return fail(502, plainError(e));
    }
  }
  return { ok: true, refreshed };
}

/** What the panel needs to say about Table and Bay, and whether sending is possible at all (a connection, a linked project). */
export async function requirementSettings(admin: SupabaseClient, tenantId: string): Promise<{ table_bay: { table: boolean; bay: boolean }; connected: boolean; hold: string | null; needs: string[] }> {
  const s = await readItemPushSettings(admin, tenantId);
  return s.ok ? { table_bay: tableBaySent(s.resolved), connected: true, hold: requirementHold(s.resolved), needs: [...s.resolved.requirement_needs] } : { table_bay: { table: false, bay: false }, connected: false, hold: null, needs: [] };
}
