import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { TenantFeatures } from "@/lib/constants";
import { loadExtension } from "@/extensions/registry";
import { buildExchangePayload, pickExchange, recordingHttp } from "@/lib/middleware/exchange";
import type { ErpHttp } from "@/lib/middleware/erp";
import { recordMessage } from "@/lib/middleware/messages";
import { logChangeBatch, type ChangeLogEntryParams } from "@/lib/changeLog";
import { CONNECTOR_ID, RUN_BUDGET_MS, clientFor, finishRun, loadD365, startRun, ALREADY_RUNNING } from "../server";
import { odataString, scopedExternalId } from "../mapping";
import { D365DeadlineError } from "../odata";
import type { D365Config } from "../types";
import { cleanItemPushOverride, itemPrefix, resolveItemPushConfig } from "./config";
import { allowLines, bomWarehouseSet, conversionLookupFields, keyPath, planProduct, stepBody, WAREHOUSE_NOT_SET, type PlannedConversion, type ProductPlan } from "./bodies";
import { loadListMap } from "@/lib/middleware/mapping/valueListStore";
import { pushApprovalBlock } from "@/lib/recordApprovals/server";
import type {
  BomLineForPush, BomLineView, CheckResult, CheckRow, ItemPushConfig, ItemPushOverride, ItemPushSelection, PartState, ProductForPush, PushStep, SendResult, StepName,
} from "./types";

// Items, bills of materials and routes, BPMSquare -> Finance & Operations.
//
//   Check  reads F&O only (item there? BOM there? components there?) and says what a Send would create. It writes nothing.
//   Send   creates what is missing, in this order per product: item, BOM header, BOM version, BOM lines, then (when switched on) route
//          header, version, operations, operation properties. Before each step it asks F&O whether the record is already there:
//          found = left exactly as it is, never changed, never deleted. A failed step stops that product only; pressing Send again
//          resumes at the first step not done, because every step looks first.
//
// Bookkeeping, all in connector_links (no new table): `item_push_item`, `item_push_bom`, `item_push_route` (one row per product, the F&O number it
// got and a content hash of what was sent) and the ordinary `products` link, so the next pull of that item finds the BPMSquare product
// instead of creating a twin. The BOM and the route are left as DRAFT: F&O approves them by a named person, and its OData refuses an
// approval from a user who is not a worker ("The value in field Approved by is not valid", seen live 2026-12-07), so a person does that in F&O.
//
// Every query names the tenant: this runs on the service-role client.

export const ITEM_PUSH_ENTITY = "item_push";
const L_ITEM = "item_push_item";
const L_BOM = "item_push_bom";
const L_ROUTE = "item_push_route";

type Admin = SupabaseClient;
export type Failure = { ok: false; status: number; headline: string; fix: string | null };

const fail = (status: number, headline: string, fix: string | null = null): Failure => ({ ok: false, status, headline, fix });
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHUNK = 15;
const escLike = (s: string) => s.replace(/[\\%_]/g, (m) => `\\${m}`);
const chunks = <T,>(xs: T[], n: number): T[][] => { const out: T[][] = []; for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n)); return out; };

// ── Preparing ────────────────────────────────────────────────────────────────

type Prepared = {
  cfg: D365Config;
  creds: Record<string, string>;
  area: string;
  conf: ItemPushConfig;
  prefix: string;
  demo: boolean;
  plans: ProductPlan[];
  /** Components that are not part of the send: their F&O numbers are checked as they are. */
  outside: string[];
  label: string;
  objectType: "contract_projects" | "products";
  objectId: string | null;
  tenantFeatures: TenantFeatures | null;
  capture: boolean;
  /** The check also reads F&O's BOM lines. */
  detail: boolean;
};

async function resolveProducts(admin: Admin, tenantId: string, sel: ItemPushSelection, max: number): Promise<{ products: ProductForPush[]; label: string; objectType: Prepared["objectType"]; objectId: string | null } | Failure> {
  const cols = "id, name, sku, category, uom, description, custom_data";
  if (sel.project_id) {
    if (!UUID_RE.test(sel.project_id)) return fail(422, "That is not a project id.");
    const { data: p } = await admin.from("contract_projects").select("id, ref, name, erp_id, custom_data").eq("id", sel.project_id).eq("tenant_id", tenantId).maybeSingle();
    if (!p) return fail(404, "That project was not found.");
    const proj = p as { id: string; ref: string | null; name: string; erp_id: string | null; custom_data: Record<string, unknown> | null };
    const found = new Map<string, ProductForPush>();
    const add = (rows: unknown) => { for (const r of (rows ?? []) as ProductForPush[]) found.set(r.id, r); };
    // A product belongs to the project when its custom data names the project, or its SKU starts with the project's item prefix
    // (F&O item numbers begin with the job number, P26/29-...).
    add((await admin.from("products").select(cols).eq("tenant_id", tenantId).eq("custom_data->>project_id", proj.id).limit(max + 1)).data);
    // Items made from the project's released drawings ("Create items and BOM") are recorded in element_items (0267); an error there
    // means the migration is not applied yet, and the other two ways still apply.
    const made = await admin.from("element_items").select("product_id").eq("tenant_id", tenantId).eq("project_id", proj.id).limit(max + 1);
    const madeIds = made.error ? [] : [...new Set(((made.data ?? []) as { product_id: string }[]).map((r) => r.product_id))];
    if (madeIds.length) add((await admin.from("products").select(cols).eq("tenant_id", tenantId).in("id", madeIds)).data);
    const prefixes = [proj.custom_data?.item_prefix, proj.erp_id].map((x) => (typeof x === "string" ? x.trim() : "")).filter(Boolean)
      .map((x) => (/[-/]$/.test(x) ? x : `${x}-`));
    for (const pre of new Set(prefixes)) add((await admin.from("products").select(cols).eq("tenant_id", tenantId).like("sku", `${escLike(pre)}%`).limit(max + 1)).data);
    if (!found.size) return fail(422, "This project has no items to send.", "Items are the ones made on the project's Items and BOM tab, or found by the project's item prefix (its ERP number) or by the project named on the product.");
    return { products: [...found.values()].sort((a, b) => (a.sku ?? "").localeCompare(b.sku ?? "")), label: `${proj.ref ?? proj.name}`, objectType: "contract_projects", objectId: proj.id };
  }
  const ids = [...new Set((sel.product_ids ?? []).filter((x) => UUID_RE.test(x)))];
  if (!ids.length) return fail(422, "Choose a project or at least one product.");
  const { data } = await admin.from("products").select(cols).eq("tenant_id", tenantId).in("id", ids.slice(0, max + 1));
  const rows = (data ?? []) as ProductForPush[];
  if (!rows.length) return fail(404, "Those products were not found.");
  return { products: rows, label: rows.length === 1 ? (rows[0].sku ?? rows[0].name) : `${rows.length} products`, objectType: "products", objectId: rows.length === 1 ? rows[0].id : null };
}

async function prepare(admin: Admin, tenantId: string, sel: ItemPushSelection): Promise<{ ok: true; prep: Prepared } | Failure> {
  const loaded = await loadD365(admin, tenantId);
  if (!loaded) return fail(409, "The ERP is not connected.", "Connect Dynamics 365 Finance and Operations first.");
  const { cfg, creds } = loaded;
  if (cfg.product !== "fo") return fail(409, "Items are sent to Finance and Operations only.", "This connection is another Dynamics 365 product.");
  if (!cfg.company) return fail(422, "The connection has no company.", "Enter the F&O legal entity (for example pcbs) on the connection, then try again.");
  const { data: t } = await admin.from("tenants").select("slug, is_demo, features, config").eq("id", tenantId).maybeSingle();
  const tenant = t as { slug: string | null; is_demo: boolean | null; features: TenantFeatures | null; config: { integration_middleware?: { payload_capture?: boolean } } | null } | null;
  if (!tenant) return fail(404, "Workspace not found.");
  const ext = await loadExtension(tenant.slug);
  const conf = resolveItemPushConfig(ext.erpItemPushDefaults?.() ?? null, cfg.item_push ?? null);

  const picked = await resolveProducts(admin, tenantId, sel, conf.max_items);
  if ("ok" in picked) return picked;
  if (picked.products.length > conf.max_items) return fail(422, `That is more than ${conf.max_items} items in one send.`, "Send them in smaller groups, or raise the limit in the item push settings.");

  // Bill of materials lines and the components they name, all inside this workspace.
  const ids = picked.products.map((p) => p.id);
  const lineRows: { parent_product_id: string; component_product_id: string; qty: number; uom: string | null; scrap_pct: number; sort_order: number }[] = [];
  for (const part of chunks(ids, 100)) {
    const { data } = await admin.from("product_bom_lines").select("parent_product_id, component_product_id, qty, uom, scrap_pct, sort_order").eq("tenant_id", tenantId).in("parent_product_id", part);
    lineRows.push(...((data ?? []) as typeof lineRows));
  }
  const allowed = allowLines(lineRows, sel.bom_allow);
  lineRows.length = 0;
  lineRows.push(...allowed);
  const compIds = [...new Set(lineRows.map((l) => l.component_product_id))];
  const comp = new Map<string, { sku: string | null; uom: string | null }>();
  for (const part of chunks(compIds, 100)) {
    const { data } = await admin.from("products").select("id, sku, uom").eq("tenant_id", tenantId).in("id", part);
    for (const c of (data ?? []) as { id: string; sku: string | null; uom: string | null }[]) comp.set(c.id, { sku: c.sku, uom: c.uom });
  }
  const sentSkus = new Set(picked.products.map((p) => (p.sku ?? "").trim()).filter(Boolean));
  const prefix = itemPrefix(conf, cfg.environment_url);
  const units = (await loadListMap(admin, tenantId, CONNECTOR_ID)).get("unit")?.rows;
  const plans = picked.products.map((p) => {
    const lines: BomLineForPush[] = lineRows.filter((l) => l.parent_product_id === p.id).map((l) => ({
      component_id: l.component_product_id, component_sku: comp.get(l.component_product_id)?.sku ?? null, component_uom: comp.get(l.component_product_id)?.uom ?? null,
      qty: Number(l.qty), uom: l.uom, scrap_pct: Number(l.scrap_pct) || 0, sort_order: l.sort_order,
    }));
    return planProduct({ product: p, lines, cfg: conf, prefix, area: cfg.company!, sentSkus, units });
  });
  const planNums = new Set(plans.map((x) => x.itemNumber));
  const outside = [...new Set(plans.flatMap((pl) => (pl.bom?.lines ?? []).map((l) => String(l.vars.component))).filter((c) => !planNums.has(c)))];
  return {
    ok: true,
    prep: {
      cfg, creds, area: cfg.company.toLowerCase(), conf, prefix, demo: tenant.is_demo === true, plans, outside, label: picked.label,
      objectType: picked.objectType, objectId: picked.objectId, tenantFeatures: tenant.features, capture: tenant.config?.integration_middleware?.payload_capture === true, detail: sel.detail === true,
    },
  };
}

// ── What F&O has ─────────────────────────────────────────────────────────────

/** conversions: per item number, the "FROM>TO" pairs F&O holds; null = they could not be read (the entity is not offered, or no lookup fields). */
type FoState = { items: Set<string>; boms: Map<string, string[]>; routes: Map<string, string[]>; bomLines: Map<string, BomLineView[]>; conversions: Map<string, Set<string>> | null };

async function readFo(client: ErpHttp, p: Prepared): Promise<FoState> {
  const extra = { "cross-company": "true" };
  const where = (values: string[], field: string, shared = false) => `${shared ? "" : `dataAreaId eq ${odataString(p.area)} and `}(${values.map((v) => `${field} eq ${odataString(v)}`).join(" or ")})`;
  const list = async (set: string, select: string[], filter: string): Promise<Record<string, unknown>[]> => {
    const rows: Record<string, unknown>[] = [];
    let page = (await client.get(set, { $select: select.join(","), $filter: filter, ...extra })) as { value?: Record<string, unknown>[]; "@odata.nextLink"?: string };
    for (let guard = 0; ; guard++) {
      rows.push(...(page.value ?? []));
      const next = page["@odata.nextLink"];
      if (!next || guard > 20) break;
      page = (await client.get(next)) as typeof page;
    }
    return rows;
  };
  const itemNumbers = [...new Set([...p.plans.map((x) => x.itemNumber), ...p.outside])];
  const items = new Set<string>();
  for (const c of chunks(itemNumbers, CHUNK)) for (const r of await list("ReleasedProductsV2", ["ItemNumber"], where(c, "ItemNumber"))) if (typeof r.ItemNumber === "string") items.add(r.ItemNumber);
  const boms = new Map<string, string[]>();
  const withBom = p.plans.filter((x) => x.bom).map((x) => x.itemNumber);
  for (const c of chunks(withBom, CHUNK)) {
    for (const r of await list(p.conf.entities.bom_version.entity_set, ["ManufacturedItemNumber", "BOMId"], where(c, "ManufacturedItemNumber"))) {
      const item = String(r.ManufacturedItemNumber ?? "");
      if (item && typeof r.BOMId === "string") boms.set(item, [...new Set([...(boms.get(item) ?? []), r.BOMId])]);
    }
  }
  const routes = new Map<string, string[]>();
  const withRoute = p.plans.filter((x) => x.route).map((x) => x.itemNumber);
  for (const c of chunks(withRoute, CHUNK)) {
    for (const r of await list(p.conf.entities.route_version.entity_set, ["ItemNumber", "RouteId"], where(c, "ItemNumber"))) {
      const item = String(r.ItemNumber ?? "");
      if (item && typeof r.RouteId === "string") routes.set(item, [...new Set([...(routes.get(item) ?? []), r.RouteId])]);
    }
  }
  // The lines of the first BOM F&O holds for each item, only when the screen asked to compare.
  const bomLines = new Map<string, BomLineView[]>();
  if (p.detail) {
    for (const [item, ids] of boms) {
      if (!ids[0]) continue;
      const rows = await list(p.conf.entities.bom_line.entity_set, ["BOMId", "ItemNumber", "Quantity", "ProductUnitSymbol", "LineNumber"], where([ids[0]], "BOMId"));
      bomLines.set(item, rows.sort((a, b) => Number(a.LineNumber ?? 0) - Number(b.LineNumber ?? 0)).map((r) => ({ item: String(r.ItemNumber ?? ""), qty: Number(r.Quantity ?? 0), uom: String(r.ProductUnitSymbol ?? "") })));
    }
  }
  // The unit conversions F&O already holds for these items. A read that fails is not a blocker: the send tries and F&O says no to a duplicate.
  let conversions: FoState["conversions"] = new Map();
  const convItems = p.plans.filter((x) => x.conversions.length).map((x) => x.itemNumber);
  const look = conversionLookupFields(p.conf.entities.unit_conversion);
  if (convItems.length) {
    if (!look) conversions = null;
    else {
      try {
        for (const c of chunks(convItems, CHUNK)) {
          for (const r of await list(p.conf.entities.unit_conversion.entity_set, [look.item, look.from, look.to], where(c, look.item, p.conf.entities.unit_conversion.shared))) {
            const item = String(r[look.item] ?? "");
            if (item) (conversions.get(item) ?? conversions.set(item, new Set()).get(item)!).add(`${String(r[look.from] ?? "")}>${String(r[look.to] ?? "")}`);
          }
        }
      } catch {
        conversions = null;
      }
    }
  }
  return { items, boms, routes, bomLines, conversions };
}

type LinkRow = { id: string; object_id: string; external_id: string; external_key: string | null; content_hash: string | null };

async function readLinks(admin: Admin, tenantId: string, ids: string[]): Promise<Record<string, Map<string, LinkRow>>> {
  const out: Record<string, Map<string, LinkRow>> = { [L_ITEM]: new Map(), [L_BOM]: new Map(), [L_ROUTE]: new Map() };
  for (const part of chunks(ids, 100)) {
    const { data } = await admin.from("connector_links").select("id, entity, object_id, external_id, external_key, content_hash")
      .eq("tenant_id", tenantId).eq("connector_id", CONNECTOR_ID).in("entity", [L_ITEM, L_BOM, L_ROUTE]).in("object_id", part);
    for (const r of (data ?? []) as (LinkRow & { entity: string })[]) out[r.entity]?.set(r.object_id, r);
  }
  return out;
}

async function putLink(admin: Admin, tenantId: string, entity: string, objectId: string, externalId: string, key: string | null, hash: string | null): Promise<string | null> {
  const patch = { external_id: externalId, external_key: key, content_hash: hash, synced_at: new Date().toISOString() };
  const { data: found } = await admin.from("connector_links").select("id").eq("tenant_id", tenantId).eq("connector_id", CONNECTOR_ID).eq("entity", entity).eq("object_id", objectId).limit(1).maybeSingle();
  if (found) {
    const { error } = await admin.from("connector_links").update(patch).eq("id", (found as { id: string }).id).eq("tenant_id", tenantId);
    return error ? error.message : null;
  }
  const { error } = await admin.from("connector_links").insert({ tenant_id: tenantId, connector_id: CONNECTOR_ID, entity, object_type: "products", object_id: objectId, direction: "push", ...patch });
  return error ? error.message : null;
}

/** The ordinary products link, so a later pull of this item finds this product and does not create a second one. */
async function linkProduct(admin: Admin, tenantId: string, objectId: string, externalId: string, key: string): Promise<void> {
  const { data } = await admin.from("connector_links").select("id").eq("tenant_id", tenantId).eq("connector_id", CONNECTOR_ID).eq("entity", "products").eq("object_id", objectId).limit(1).maybeSingle();
  if (data) return;
  // A unique violation means another record already holds that F&O number (a pull got there first): leave it alone.
  await admin.from("connector_links").insert({ tenant_id: tenantId, connector_id: CONNECTOR_ID, entity: "products", object_type: "products", object_id: objectId, external_id: externalId, external_key: key, direction: "push" });
}

// ── Check ────────────────────────────────────────────────────────────────────

/** Where one part (item, BOM, route) stands. A link with no hash is a send that stopped half way: it continues. */
function stateOf(existsInFo: boolean, link: LinkRow | undefined, hash: string): PartState {
  if (!existsInFo) return "new";
  if (!link) return "exists";
  if (link.content_hash === null) return "partial";
  return link.content_hash === hash ? "sent" : "changed";
}

function rowsFor(p: Prepared, fo: FoState | null, links: Awaited<ReturnType<typeof readLinks>>): CheckRow[] {
  return p.plans.map((pl): CheckRow => {
    const blockers = [...pl.problems];
    const warnings = [...pl.warnings];
    if (pl.item.missing.length) blockers.push(`F&O needs ${pl.item.missing.join(", ")} for the item. Set it under the item push settings.`);
    if (pl.bom?.missing.length) blockers.push(`Each BOM line needs ${pl.bom.missing.join(", ")}.`);
    if (pl.routeSetup.length) warnings.push(routeSetupLine(pl.routeSetup));
    const itemThere = fo ? fo.items.has(pl.itemNumber) : false;
    const item = stateOf(itemThere, links[L_ITEM].get(pl.productId), pl.item.hash);
    let bom: PartState = "none";
    if (pl.bom) {
      const there = fo ? (fo.boms.get(pl.itemNumber)?.length ?? 0) > 0 : false;
      bom = stateOf(there, links[L_BOM].get(pl.productId), pl.bom.hash);
      if (there && bom === "exists") warnings.push("F&O already has a BOM for this item. It is left as it is.");
      if (fo) {
        const gone = pl.bom.lines.map((l) => String(l.vars.component)).filter((c) => !fo.items.has(c) && !p.plans.some((x) => x.itemNumber === c));
        if (gone.length && (bom === "new" || bom === "partial")) blockers.push(`${gone.length === 1 ? "Component" : "Components"} ${gone.slice(0, 4).join(", ")}${gone.length > 4 ? ` and ${gone.length - 4} more` : ""} ${gone.length === 1 ? "is" : "are"} not in F&O.`);
      }
    }
    let route: PartState = "none";
    if (pl.route) {
      const there = fo ? (fo.routes.get(pl.itemNumber)?.length ?? 0) > 0 : false;
      route = stateOf(there, links[L_ROUTE].get(pl.productId), pl.route.hash);
      if (there && route === "exists") warnings.push("F&O already has a route for this item. It is left as it is.");
    }
    if (item === "changed") warnings.push("The product changed since it was sent. F&O is not changed from here: edit the item there.");
    if (bom === "changed") warnings.push("The BOM changed since it was sent. F&O is not changed from here: add a new BOM version there.");
    if (route === "changed") warnings.push("The route changed since it was sent. F&O is not changed from here.");
    const row: CheckRow = { product_id: pl.productId, sku: pl.sku, item_number: pl.itemNumber, name: pl.name, item, bom, route, blockers, warnings };
    if (pl.routeSetup.length) row.route_setup = pl.routeSetup;
    if (pl.conversions.length) {
      const held = fo?.conversions?.get(pl.itemNumber);
      row.conversions = pl.conversions.map((c) => ({ kind: c.kind, from: c.from, to: c.to, factor: c.factor, state: !fo || !fo.conversions ? "unknown" : held?.has(`${c.from}>${c.to}`) ? "exists" : "new" }));
    }
    if (p.detail && pl.bom) {
      const held = fo?.bomLines.get(pl.itemNumber) ?? null;
      row.compare = {
        sending: pl.bom.lines.map((l) => ({ item: String(l.vars.component), qty: Number(l.vars.qty), uom: String(l.vars.uom ?? "") })),
        in_fo: fo ? held : null, fo_bom_id: fo?.boms.get(pl.itemNumber)?.[0] ?? null,
      };
    }
    return row;
  });
}

/** The one sentence a send or a check says when a route was left out. */
export const routeSetupLine = (what: readonly string[]): string => `Route needs setup: ${what.join(", ")}. Only the route is left out; the item and BOM go ahead.`;

const AFTER_BOM = "The BOM is created as a draft. In F&O open it and approve and activate it: F&O only accepts an approval from a named person.";
const AFTER_ROUTE = "The route is created as a draft. Approve and activate it in F&O in the same way.";

function summarise(p: Prepared, rows: CheckRow[], fo: FoState | null): CheckResult {
  const blocked = rows.filter((r) => r.blockers.length).length;
  const todo = (x: PartState) => x === "new" || x === "partial";
  const newItems = rows.filter((r) => todo(r.item) && !r.blockers.length).length;
  const newBoms = rows.filter((r) => todo(r.bom) && !r.blockers.length).length;
  const newRoutes = rows.filter((r) => todo(r.route) && !r.blockers.length).length;
  const newUnits = rows.filter((r) => !r.blockers.length).flatMap((r) => r.conversions ?? []).filter((c) => c.state === "new").length;
  const ready = rows.filter((r) => !r.blockers.length).length;
  const after: string[] = [];
  if (newBoms) after.push(AFTER_BOM);
  if (newRoutes) after.push(AFTER_ROUTE);
  const headline = p.demo ? "Demo workspace: nothing is read from or sent to the ERP."
    : blocked ? `${blocked} of ${rows.length} ${rows.length === 1 ? "item is" : "items are"} not ready to send.`
    : !fo ? "Checked offline."
    : newItems + newBoms + newRoutes === 0 ? (newUnits ? `Ready: ${newUnits} new unit conversion${newUnits === 1 ? "" : "s"}. The rest is already in F&O.` : "Everything is already in F&O.")
    : `Ready: ${newItems} new ${newItems === 1 ? "item" : "items"}, ${newBoms} new ${newBoms === 1 ? "BOM" : "BOMs"}${p.conf.routes ? `, ${newRoutes} new ${newRoutes === 1 ? "route" : "routes"}` : ""}.`;
  return {
    ok: blocked === 0 && !p.demo, headline, environment: p.cfg.environment_url, company: p.area, prefix: p.prefix, rows,
    counts: { products: rows.length, new_items: newItems, new_boms: newBoms, new_routes: newRoutes, ready, blocked }, after,
  };
}

export async function checkItemPush(admin: Admin, tenantId: string, sel: ItemPushSelection, deps: { http?: ErpHttp } = {}): Promise<{ ok: true; result: CheckResult } | Failure> {
  const prep = await prepare(admin, tenantId, sel);
  if (!prep.ok) return prep;
  const p = prep.prep;
  const links = await readLinks(admin, tenantId, p.plans.map((x) => x.productId));
  if (p.demo) return { ok: true, result: summarise(p, rowsFor(p, null, links), null) };
  try {
    const client = deps.http ?? (await clientFor(admin, tenantId, p.cfg, p.creds, Date.now() + 90_000));
    const fo = await readFo(client, p);
    return { ok: true, result: summarise(p, rowsFor(p, fo, links), fo) };
  } catch (e) {
    return fail(502, "F&O could not be read.", plainError(e));
  }
}

// ── Send ─────────────────────────────────────────────────────────────────────

/** What went wrong in words a person can act on, from F&O's own answer. */
export function plainError(e: unknown): string {
  const x = e as { status?: number; message?: string };
  const m = (x.message ?? "Unexpected error").replace(/\s+/g, " ").trim();
  if (x.status === 401) return "F&O refused the sign-in. The app secret may have expired: Test the connection.";
  if (x.status === 403) return "The F&O user may not write this. Ask the F&O administrator to allow the integration user to create items, BOMs and routes.";
  if (x.status === 404) return `F&O does not offer that table to integrations (${m}). Check the entity name in the item push settings.`;
  if (x.status === 429 || (x.status ?? 0) >= 500 || x.status === 0) return `F&O is busy or did not answer (${m}). Press Send again: nothing is sent twice.`;
  return m.replace(/^Write failed for table row of type '[^']+'\.\s*/i, "").replace(/^Infolog:\s*/i, "").replace(/Warning:\s*/g, "").slice(0, 400);
}

type Ctx = {
  admin: Admin; tenantId: string; p: Prepared; client: ErpHttp; fo: FoState;
  links: Awaited<ReturnType<typeof readLinks>>; steps: PushStep[]; deadline: number;
  counts: SendResult["counts"]; changes: ChangeLogEntryParams[]; userId: string | null;
};

const STEP_LIMIT = 400;
function note(c: Ctx, pl: ProductPlan, step: StepName, key: string, status: PushStep["status"], message?: string, http?: number | null) {
  if (c.steps.length < STEP_LIMIT) c.steps.push({ sku: pl.sku, step, key, status, ...(message ? { message } : {}), ...(http !== undefined ? { http } : {}) });
}

/** One product, in order. Returns false when a step failed (the product stops there). */
async function sendProduct(c: Ctx, pl: ProductPlan): Promise<boolean> {
  const area = c.p.cfg.company!.toLowerCase();
  const E = c.p.conf.entities;
  const failStep: FailStep = (step, key, e) => {
    // Out of time is not a failure of the step: the loop stops and the next press continues.
    if (e instanceof D365DeadlineError) throw e;
    const x = e as { status?: number };
    note(c, pl, step, key, "failed", plainError(e), x.status ?? null);
    c.counts.failed++;
    return false;
  };
  const ext = scopedExternalId("fo", area, pl.itemNumber);

  // 1. The item. Found in F&O = left exactly as it is.
  const link = c.links[L_ITEM].get(pl.productId);
  const there = c.fo.items.has(pl.itemNumber);
  const hasUpdate = !!pl.item.update && Object.keys(pl.item.update).some((k) => k !== "dataAreaId");
  let runUpdate = false;
  let keepHash: string | null = pl.item.hash;
  if (!there) {
    try {
      await c.client.create(E.item.entity_set, pl.item.body);
    } catch (e) { return failStep("item", pl.itemNumber, e); }
    note(c, pl, "item", pl.itemNumber, "created");
    c.counts.items_created++;
    c.fo.items.add(pl.itemNumber);
    runUpdate = hasUpdate;
    // Recorded at once, without a hash: if the next call fails, the next send knows this item is not finished.
    const err = await putLink(c.admin, c.tenantId, L_ITEM, pl.productId, ext, pl.itemNumber, null);
    if (err) { note(c, pl, "item", pl.itemNumber, "failed", `Created in F&O but not recorded (${err}). Do not send it again; contact support.`); c.counts.failed++; return false; }
    c.changes.push({ tenantId: c.tenantId, objectType: "products", objectId: pl.productId, objectLabel: pl.sku, action: "update", actorId: c.userId, actorEmail: null, changes: [{ field: "sent to Dynamics 365 as item", from: null, to: pl.itemNumber }] });
  } else if (!link) {
    note(c, pl, "item", pl.itemNumber, "adopted", "Already in F&O. Left as it is.");
    c.counts.unchanged++;
  } else if (link.content_hash === null) {
    note(c, pl, "item", pl.itemNumber, "exists", "Created by an earlier send; finishing it.");
    runUpdate = hasUpdate;
  } else if (link.content_hash !== pl.item.hash) {
    note(c, pl, "item", pl.itemNumber, "changed", "Changed in BPMSquare since it was sent. F&O is not changed from here.");
    c.counts.changed++;
    keepHash = link.content_hash;
  } else {
    note(c, pl, "item", pl.itemNumber, "unchanged");
    c.counts.unchanged++;
  }
  if (runUpdate) {
    const upd = { ...pl.item.update! };
    delete upd.dataAreaId;
    // Without cross-company F&O looks for the key in the user's default company only, so an item made in another one is "not found".
    try {
      await c.client.requestRaw("PATCH", keyPath(E.item_update.entity_set, { dataAreaId: area, ItemNumber: pl.itemNumber }), { query: { "cross-company": "true" }, body: upd, headers: { "If-Match": "*" } });
    } catch (e) { return failStep("item_update", pl.itemNumber, e); }
    note(c, pl, "item_update", pl.itemNumber, "created");
  }
  const itemErr = await putLink(c.admin, c.tenantId, L_ITEM, pl.productId, ext, pl.itemNumber, keepHash);
  if (itemErr) { note(c, pl, "item", pl.itemNumber, "failed", `Could not record the item (${itemErr}).`); c.counts.failed++; return false; }
  await linkProduct(c.admin, c.tenantId, pl.productId, ext, pl.itemNumber);

  // 2. Unit conversions (a failed one is named and the rest of the product goes ahead), 3. the bill of materials, 4. the route.
  await sendConversions(c, pl);
  if (pl.bom && !(await sendBom(c, pl, failStep))) return false;
  if (pl.route && !(await sendRoute(c, pl, failStep))) return false;
  return true;
}

type FailStep = (step: StepName, key: string, e: unknown) => false;

/** One product-specific conversion per kind switched on. Found in F&O = left as it is. A failure is noted and does not stop the BOM. */
async function sendConversions(c: Ctx, pl: ProductPlan): Promise<void> {
  if (!pl.conversions.length) return;
  const E = c.p.conf.entities;
  const held = c.fo.conversions?.get(pl.itemNumber);
  for (const cv of pl.conversions as PlannedConversion[]) {
    const key = `${pl.itemNumber} ${cv.from}>${cv.to}`;
    if (held?.has(`${cv.from}>${cv.to}`)) { note(c, pl, "unit_conversion", key, "exists", "Already in F&O. Left as it is."); c.counts.unchanged++; continue; }
    try {
      await c.client.create(E.unit_conversion.entity_set, cv.body);
    } catch (e) {
      if (e instanceof D365DeadlineError) throw e;
      note(c, pl, "unit_conversion", key, "failed", `The unit ${cv.from} to ${cv.to} was refused by D365 (${plainError(e)}). Check the Unit list in the middleware mapping.`, (e as { status?: number }).status ?? null);
      c.counts.failed++;
      continue;
    }
    note(c, pl, "unit_conversion", key, "created");
    c.counts.conversions_created++;
  }
}

/** Does a header-and-version document (a BOM or a route) of this product already stand in F&O? Four cases: not there (create it), there
 *  and not ours (leave it), ours and finished (report), ours and unfinished (carry on from the first missing part). */
async function sendBom(c: Ctx, pl: ProductPlan, failStep: FailStep): Promise<boolean> {
  const bom = pl.bom!;
  const area = c.p.cfg.company!.toLowerCase();
  const E = c.p.conf.entities;
  const there = c.fo.boms.get(pl.itemNumber) ?? [];
  const link = c.links[L_BOM].get(pl.productId);
  const unfinished = !!link && link.content_hash === null;
  if (there.length && !unfinished) {
    if (!link) {
      note(c, pl, "bom_header", there[0], "adopted", "F&O already has a BOM for this item. Left as it is.");
      await putLink(c.admin, c.tenantId, L_BOM, pl.productId, scopedExternalId("fo", area, there[0]), there[0], bom.hash);
      c.counts.unchanged++;
    } else if (link.content_hash !== bom.hash) {
      note(c, pl, "bom_header", there[0], "changed", "The BOM changed in BPMSquare since it was sent. Add a new BOM version in F&O.");
      c.counts.changed++;
    } else {
      note(c, pl, "bom_header", there[0], "unchanged");
      c.counts.unchanged++;
    }
    return true;
  }
  // The header: the number an earlier send kept, else a lookup by name (a lost answer), else create it.
  const name = String(bom.headerVars.bom_name);
  let bomId = link?.external_key ?? null;
  if (!bomId) {
    try {
      const found = (await c.client.get(E.bom_header.entity_set, { $filter: `dataAreaId eq ${odataString(area)} and BOMName eq ${odataString(name)}`, $select: "BOMId", "cross-company": "true" })) as { value?: { BOMId?: string }[] };
      bomId = found.value?.[0]?.BOMId ?? null;
    } catch (e) { return failStep("bom_header", name, e); }
  }
  if (bomId) note(c, pl, "bom_header", bomId, "exists", "Header from an earlier send; carrying on.");
  else {
    try {
      const made = await c.client.create(E.bom_header.entity_set, stepBody(c.p.conf, "bom_header", bom.headerVars, area));
      bomId = typeof made.row.BOMId === "string" ? made.row.BOMId : null;
    } catch (e) { return failStep("bom_header", name, e); }
    if (!bomId) return failStep("bom_header", name, new Error("F&O did not return the BOM number. Press Send again: it is looked up by name first."));
    note(c, pl, "bom_header", bomId, "created");
  }
  // The number is kept before anything else is written, so a stop in the middle continues on this header.
  const keep = await putLink(c.admin, c.tenantId, L_BOM, pl.productId, scopedExternalId("fo", area, bomId), bomId, null);
  if (keep) { note(c, pl, "bom_header", bomId, "failed", `BOM ${bomId} was created in F&O but not recorded (${keep}). Do not send this item again; contact support.`); c.counts.failed++; return false; }
  if (there.includes(bomId)) note(c, pl, "bom_version", bomId, "exists");
  else {
    try {
      await c.client.create(E.bom_version.entity_set, stepBody(c.p.conf, "bom_version", { ...bom.headerVars, bom_id: bomId }, area));
      note(c, pl, "bom_version", bomId, "created");
    } catch (e) { return failStep("bom_version", bomId, e); }
  }
  let haveLines = new Set<number>();
  try {
    const rows = (await c.client.get(E.bom_line.entity_set, { $filter: `dataAreaId eq ${odataString(area)} and BOMId eq ${odataString(bomId)}`, $select: "LineNumber", "cross-company": "true" })) as { value?: { LineNumber?: number }[] };
    haveLines = new Set((rows.value ?? []).map((r) => Number(r.LineNumber)));
  } catch (e) { return failStep("bom_line", bomId, e); }
  for (const l of bom.lines) {
    if (Date.now() > c.deadline) { note(c, pl, "bom_line", `${bomId}/${l.line_no}`, "skipped", "Out of time. Press Send again to continue."); c.counts.skipped++; return false; }
    if (haveLines.has(l.line_no)) { note(c, pl, "bom_line", `${bomId}/${l.line_no}`, "exists"); continue; }
    try {
      await c.client.create(E.bom_line.entity_set, stepBody(c.p.conf, "bom_line", { ...l.vars, bom_id: bomId }, area));
    } catch (e) { return failStep("bom_line", `${bomId}/${l.line_no} ${l.component_sku}`, e); }
    note(c, pl, "bom_line", `${bomId}/${l.line_no}`, "created");
  }
  await putLink(c.admin, c.tenantId, L_BOM, pl.productId, scopedExternalId("fo", area, bomId), bomId, bom.hash);
  c.counts.boms_created++;
  return true;
}

async function sendRoute(c: Ctx, pl: ProductPlan, failStep: FailStep): Promise<boolean> {
  const route = pl.route!;
  const area = c.p.cfg.company!.toLowerCase();
  const E = c.p.conf.entities;
  const there = c.fo.routes.get(pl.itemNumber) ?? [];
  const link = c.links[L_ROUTE].get(pl.productId);
  const unfinished = !!link && link.content_hash === null;
  if (there.length && !unfinished) {
    if (!link) {
      note(c, pl, "route_header", there[0], "adopted", "F&O already has a route for this item. Left as it is.");
      await putLink(c.admin, c.tenantId, L_ROUTE, pl.productId, scopedExternalId("fo", area, there[0]), there[0], route.hash);
      c.counts.unchanged++;
    } else if (link.content_hash !== route.hash) {
      note(c, pl, "route_header", there[0], "changed", "The route changed in BPMSquare since it was sent. F&O is not changed from here.");
      c.counts.changed++;
    } else {
      note(c, pl, "route_header", there[0], "unchanged");
      c.counts.unchanged++;
    }
    return true;
  }
  const name = String(route.headerVars.route_name);
  let routeId = link?.external_key ?? null;
  if (!routeId) {
    try {
      const found = (await c.client.get(E.route_header.entity_set, { $filter: `dataAreaId eq ${odataString(area)} and RouteName eq ${odataString(name)}`, $select: "RouteId", "cross-company": "true" })) as { value?: { RouteId?: string }[] };
      routeId = found.value?.[0]?.RouteId ?? null;
    } catch (e) { return failStep("route_header", name, e); }
  }
  if (routeId) note(c, pl, "route_header", routeId, "exists", "Header from an earlier send; carrying on.");
  else {
    try {
      const made = await c.client.create(E.route_header.entity_set, stepBody(c.p.conf, "route_header", route.headerVars, area));
      routeId = typeof made.row.RouteId === "string" ? made.row.RouteId : null;
    } catch (e) { return failStep("route_header", name, e); }
    if (!routeId) return failStep("route_header", name, new Error("F&O did not return the route number. Press Send again: it is looked up by name first."));
    note(c, pl, "route_header", routeId, "created");
  }
  const keep = await putLink(c.admin, c.tenantId, L_ROUTE, pl.productId, scopedExternalId("fo", area, routeId), routeId, null);
  if (keep) { note(c, pl, "route_header", routeId, "failed", `Route ${routeId} was created in F&O but not recorded (${keep}). Do not send this item again; contact support.`); c.counts.failed++; return false; }
  if (there.includes(routeId)) note(c, pl, "route_version", routeId, "exists");
  else {
    try {
      await c.client.create(E.route_version.entity_set, stepBody(c.p.conf, "route_version", { ...route.headerVars, route_id: routeId }, area));
      note(c, pl, "route_version", routeId, "created");
    } catch (e) { return failStep("route_version", routeId, e); }
  }
  const haveOps = new Set<number>();
  const haveProps = new Set<string>();
  try {
    const ops = (await c.client.get(E.route_operation.entity_set, { $filter: `dataAreaId eq ${odataString(area)} and RouteId eq ${odataString(routeId)}`, $select: "OperationNumber", "cross-company": "true" })) as { value?: { OperationNumber?: number }[] };
    for (const r of ops.value ?? []) haveOps.add(Number(r.OperationNumber));
    const props = (await c.client.get(E.route_properties.entity_set, { $filter: `dataAreaId eq ${odataString(area)} and RouteId eq ${odataString(routeId)}`, $select: "OperationId", "cross-company": "true" })) as { value?: { OperationId?: string }[] };
    for (const r of props.value ?? []) haveProps.add(String(r.OperationId));
  } catch (e) { return failStep("route_operation", routeId, e); }
  for (const o of route.ops) {
    if (Date.now() > c.deadline) { note(c, pl, "route_operation", `${routeId}/${o.op_no}`, "skipped", "Out of time. Press Send again to continue."); c.counts.skipped++; return false; }
    const vars = { ...o.vars, route_id: routeId };
    if (!haveOps.has(o.op_no)) {
      try { await c.client.create(E.route_operation.entity_set, stepBody(c.p.conf, "route_operation", vars, area)); } catch (e) { return failStep("route_operation", `${routeId}/${o.op_no}`, e); }
      note(c, pl, "route_operation", `${routeId}/${o.op_no}`, "created");
    }
    if (!haveProps.has(String(o.vars.operation_id))) {
      try { await c.client.create(E.route_properties.entity_set, stepBody(c.p.conf, "route_properties", vars, area)); } catch (e) { return failStep("route_properties", `${routeId}/${o.vars.operation_id}`, e); }
      note(c, pl, "route_properties", `${routeId}/${o.vars.operation_id}`, "created");
    }
  }
  await putLink(c.admin, c.tenantId, L_ROUTE, pl.productId, scopedExternalId("fo", area, routeId), routeId, route.hash);
  c.counts.routes_created++;
  return true;
}

export async function sendItemPush(
  admin: Admin, tenantId: string, userId: string | null, sel: ItemPushSelection,
  opts: { trigger?: "manual" | "schedule"; http?: ErpHttp; deadline?: number } = {},
): Promise<{ ok: true; result: SendResult } | Failure> {
  const prep = await prepare(admin, tenantId, sel);
  if (!prep.ok) return prep;
  const p = prep.prep;
  if (p.demo) return fail(409, "This is a demo workspace: nothing is sent to the ERP.", "Press Check to see what would be sent.");
  // An approval somebody was asked for holds the push, whichever screen started it. No approval asked = nothing to wait for.
  const held = await pushApprovalBlock(admin, tenantId, p.plans.map((x) => x.productId));
  if (held) return fail(409, held, null);
  const started = Date.now();
  const deadline = opts.deadline ?? started + RUN_BUDGET_MS;
  const run = await startRun(admin, tenantId, ITEM_PUSH_ENTITY, "push", opts.trigger ?? "manual", userId);
  if (run.locked) return fail(409, ALREADY_RUNNING, null);

  const zero: SendResult["counts"] = { items_created: 0, boms_created: 0, routes_created: 0, conversions_created: 0, unchanged: 0, changed: 0, failed: 0, skipped: 0 };
  const steps: PushStep[] = [];
  let recorder: ReturnType<typeof recordingHttp> | null = null;
  const changes: ChangeLogEntryParams[] = [];
  try {
    const raw = opts.http ?? (await clientFor(admin, tenantId, p.cfg, p.creds, started + 290_000));
    recorder = recordingHttp(raw);
    const links = await readLinks(admin, tenantId, p.plans.map((x) => x.productId));
    const fo = await readFo(recorder.http, p);
    const rows = rowsFor(p, fo, links);
    const ctx: Ctx = { admin, tenantId, p, client: recorder.http, fo, links, steps, deadline, counts: { ...zero }, changes, userId };
    let stopped = false;
    for (let i = 0; i < p.plans.length; i++) {
      const pl = p.plans[i];
      const row = rows[i];
      if (stopped || Date.now() > deadline) { stopped = true; ctx.counts.skipped++; continue; }
      if (row.blockers.length) { note(ctx, pl, "item", pl.itemNumber, "skipped", row.blockers[0]); ctx.counts.skipped++; continue; }
      try {
        await sendProduct(ctx, pl);
      } catch (e) {
        if (e instanceof D365DeadlineError) { stopped = true; note(ctx, pl, "item", pl.itemNumber, "skipped", "Out of time. Press Send again to continue."); ctx.counts.skipped++; continue; }
        note(ctx, pl, "item", pl.itemNumber, "failed", plainError(e));
        ctx.counts.failed++;
      }
    }
    if (changes.length) await logChangeBatch(admin, changes);
    const c = ctx.counts;
    const bad = c.failed > 0;
    const after: string[] = [];
    if (c.boms_created) after.push(AFTER_BOM);
    if (c.boms_created && !bomWarehouseSet(p.conf)) after.push(WAREHOUSE_NOT_SET);
    if (c.routes_created) after.push(AFTER_ROUTE);
    for (const pl of p.plans) if (pl.routeSetup.length && !rows[p.plans.indexOf(pl)].blockers.length) after.push(`${pl.sku}: ${routeSetupLine(pl.routeSetup)}`);
    const firstFail = steps.find((s) => s.status === "failed");
    const headline = bad
      ? `${c.failed} step${c.failed === 1 ? "" : "s"} failed. ${c.items_created} item${c.items_created === 1 ? "" : "s"} and ${c.boms_created} BOM${c.boms_created === 1 ? "" : "s"} were created before that.`
      : c.skipped && !c.items_created && !c.boms_created && !c.routes_created ? `Nothing was sent: ${c.skipped} not ready or out of time.`
      : c.items_created + c.boms_created + c.routes_created + c.conversions_created === 0 ? "Everything was already in F&O. Nothing was sent twice."
      : `Sent ${c.items_created} item${c.items_created === 1 ? "" : "s"}, ${c.boms_created} BOM${c.boms_created === 1 ? "" : "s"}${p.conf.routes ? `, ${c.routes_created} route${c.routes_created === 1 ? "" : "s"}` : ""}${c.conversions_created ? `, ${c.conversions_created} unit conversion${c.conversions_created === 1 ? "" : "s"}` : ""} to F&O.${c.skipped ? ` ${c.skipped} not sent: press Send again.` : ""}`;
    const result: SendResult = { ok: !bad, headline, fix: bad ? (firstFail ? `${firstFail.sku}: ${firstFail.message ?? "failed"}` : null) : null, runId: run.runId, steps, counts: c, after };
    await finishRun(admin, tenantId, run.runId, { read: p.plans.length, created: c.items_created + c.boms_created + c.routes_created + c.conversions_created, updated: 0, unchanged: c.unchanged, skipped: c.skipped, failed: c.failed },
      steps.filter((s) => s.status === "failed").slice(0, 25).map((s) => `${s.sku} ${s.step}: ${s.message ?? ""}`), null, null);
    await recordItemPushMessage(admin, tenantId, p, result, recorder, Date.now() - started, opts.trigger ?? "manual");
    return { ok: true, result };
  } catch (e) {
    const msg = plainError(e);
    await finishRun(admin, tenantId, run.runId, { read: p.plans.length, created: 0, updated: 0, unchanged: 0, skipped: 0, failed: 1 }, [], msg, null);
    const result: SendResult = { ok: false, headline: "The send could not run.", fix: msg, runId: run.runId, steps, counts: { ...zero, failed: 1 }, after: [] };
    await recordItemPushMessage(admin, tenantId, p, result, recorder, Date.now() - started, opts.trigger ?? "manual");
    return { ok: true, result };
  }
}

/** The F&O item numbers a send created or matched, for the Monitor's ERP column: up to three, then "+n". Null when none was reached. */
export function erpNumberOfSteps(steps: readonly PushStep[]): string | null {
  const nums: string[] = [];
  for (const st of steps) {
    if (st.step !== "item" || !["created", "adopted", "exists", "unchanged", "changed"].includes(st.status)) continue;
    if (st.key && !nums.includes(st.key)) nums.push(st.key);
  }
  if (nums.length === 0) return null;
  return nums.length <= 3 ? nums.join(", ") : `${nums.slice(0, 3).join(", ")} +${nums.length - 3}`;
}

/** One Monitor line per send: the headline, the counts and the steps, with the call that failed (or the last write) behind View request / response. */
async function recordItemPushMessage(admin: Admin, tenantId: string, p: Prepared, r: SendResult, rec: ReturnType<typeof recordingHttp> | null, durationMs: number, trigger: string) {
  const call = rec ? pickExchange(rec.calls) : null;
  await recordMessage(admin, {
    tenantId, direction: "out", channel: "connector", connectorId: CONNECTOR_ID, entity: ITEM_PUSH_ENTITY,
    objectType: p.objectType, objectId: p.objectId, refLabel: `${p.label} items and BOM`,
    status: r.ok ? "ok" : "failed", error: r.ok ? null : (r.fix ?? r.headline), durationMs, correlationId: r.runId,
    summary: {
      kind: "item_push", trigger, headline: r.headline, ...(r.fix ? { fix: r.fix } : {}), counts: r.counts, after: r.after,
      prefix: p.prefix, steps: r.steps.slice(0, 80), ...(erpNumberOfSteps(r.steps) ? { erp_number: erpNumberOfSteps(r.steps) } : {}),
    },
    exchange: call ? buildExchangePayload({ ...call, durationMs: call.durationMs }) : null,
  }, p.capture);
}

// ── Settings ─────────────────────────────────────────────────────────────────

/** What is in force (generic default, extension default, saved) and what is saved. Admin routes only. */
export async function readItemPushSettings(admin: Admin, tenantId: string): Promise<{ ok: true; resolved: ItemPushConfig; saved: ItemPushOverride | null; prefix: string } | Failure> {
  const loaded = await loadD365(admin, tenantId);
  if (!loaded) return fail(409, "The ERP is not connected.");
  const { data: t } = await admin.from("tenants").select("slug").eq("id", tenantId).maybeSingle();
  const ext = await loadExtension((t as { slug: string | null } | null)?.slug ?? null);
  const resolved = resolveItemPushConfig(ext.erpItemPushDefaults?.() ?? null, loaded.cfg.item_push ?? null);
  return { ok: true, resolved, saved: loaded.cfg.item_push ?? null, prefix: itemPrefix(resolved, loaded.cfg.environment_url) };
}

/** Save the connection's own item push settings (a whole replacement; null clears them). */
export async function saveItemPushSettings(admin: Admin, tenantId: string, raw: unknown): Promise<{ ok: true } | Failure> {
  const loaded = await loadD365(admin, tenantId);
  if (!loaded) return fail(409, "The ERP is not connected.");
  let cleaned: ItemPushOverride | undefined;
  try {
    cleaned = raw === null ? undefined : cleanItemPushOverride(raw);
  } catch (e) {
    return fail(422, (e as Error).message);
  }
  const cfg = { ...loaded.cfg } as D365Config;
  if (cleaned && Object.keys(cleaned).length) cfg.item_push = cleaned;
  else delete cfg.item_push;
  const { error } = await admin.from("tenant_connectors").update({ config: cfg as unknown as Record<string, string>, updated_at: new Date().toISOString() })
    .eq("tenant_id", tenantId).eq("connector_id", CONNECTOR_ID);
  if (error) return fail(500, "The settings could not be saved.", error.message);
  return { ok: true };
}
