import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { insertWithMasterRef } from "@/lib/masterRef";
import { logChangeBatch, type ChangeLogEntryParams } from "@/lib/changeLog";
import { getExtension } from "@/extensions/registry";
import { loadReleasedElements, type ReleasedElement } from "@/lib/drawings/released";
import { isMissingSchema } from "@/lib/tender/server";
import { buildItem } from "./engine";
import { resolveConfig } from "./config";
import { classify, dedupeByCode, diffBom, missingComponents, sameRoute, summariseByType, type BomDiff, type DesiredLine, type ExistingLine, type MissingComponent, type TypeSummary } from "./plan";
import type { BomLineOut, ElementItemConfig, ItemSpec, RouteOut } from "./types";
import { MAX_PREVIEW_ROWS, type Preview, type PreviewRow } from "./view";

// Reads a project's RELEASED drawing elements and prepares (preview) or writes (apply) one finished item per element number with its bill of
// materials. Everything goes through the service-role client and every query names the tenant (MULTI_TENANT_GUARDRAILS.md). The same element
// number is the same item: it is looked up by sku first, so pressing the button twice never adds a second one. Nothing here talks to the ERP:
// the push reads the products and product_bom_lines this leaves behind.

const CONNECTOR_ID = "dynamics365";
export const KIT_TYPE = "bom_kit";
const IN_CHUNK = 100;

export type RuleSource = "workspace" | "default" | "none";

/** The rule set in force for a workspace: its saved copy, else its extension's default. */
export async function loadRules(admin: SupabaseClient, tenantId: string): Promise<{ config: ElementItemConfig | null; source: RuleSource }> {
  const { data } = await admin.from("tenants").select("slug, config").eq("id", tenantId).maybeSingle();
  const row = data as { slug?: string | null; config?: { element_items?: unknown } | null } | null;
  const ext = await getExtension(row?.slug ?? null);
  return resolveConfig(row?.config?.element_items, ext.elementItemDefaults?.() ?? null);
}

/** The released elements of a project: the drawings filed under it and under the tender it was made from, through the ONE reader. */
export async function loadProjectElements(admin: SupabaseClient, tenantId: string, project: { id: string; source_opportunity_id?: string | null }): Promise<{ rows: ReleasedElement[]; pending: boolean }> {
  const [byProject, byTender] = await Promise.all([
    loadReleasedElements(admin, { tenantId, projectId: project.id }),
    project.source_opportunity_id ? loadReleasedElements(admin, { tenantId, opportunityId: project.source_opportunity_id }) : Promise.resolve({ rows: [] as ReleasedElement[], pending: false }),
  ]);
  const seen = new Set<string>();
  const rows: ReleasedElement[] = [];
  for (const e of [...byProject.rows, ...byTender.rows]) { if (!seen.has(e.id)) { seen.add(e.id); rows.push(e); } }
  return { rows, pending: byProject.pending || byTender.pending };
}

export type PlanAction = "create" | "update" | "unchanged" | "locked";
export type PlanRow = {
  spec: ItemSpec;
  action: PlanAction;
  /** Why a row is locked or why it is changing, in a few words. */
  note: string | null;
  product_id: string | null;
  drawing_id: string;
  drawing_no: string;
  revision_id: string;
  rev_label: string;
  /** Components in the spec that are not products of this workspace (by item number). */
  not_in_bpm: string[];
  /** Resolved lines: the ones that will be written (component product known). */
  write: (BomLineOut & { component_id: string })[];
  diff: BomDiff;
  route_changed: boolean;
};

export type Plan = {
  rows: PlanRow[];
  counts: { elements: number; create: number; update: number; unchanged: number; locked: number; bom_lines: number; duplicates: number; no_code: number; attr_elements: number };
  types: TypeSummary[];
  missing: MissingComponent[];
  /** The 0267 table is not there: route proposals cannot be kept. */
  link_table_pending: boolean;
};

type ProductRow = { id: string; sku: string | null; name: string | null; category: string | null; uom: string | null; item_type: string | null };

async function inChunks<T>(values: readonly string[], run: (chunk: string[]) => Promise<T[]>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < values.length; i += IN_CHUNK) out.push(...(await run(values.slice(i, i + IN_CHUNK))));
  return out;
}

async function productsBySku(admin: SupabaseClient, tenantId: string, skus: readonly string[]): Promise<Map<string, ProductRow>> {
  const rows = await inChunks<ProductRow>(skus, async (chunk) => {
    const { data } = await admin.from("products").select("id, sku, name, category, uom, item_type").eq("tenant_id", tenantId).in("sku", chunk).order("created_at", { ascending: true });
    return (data ?? []) as ProductRow[];
  });
  // Two products sharing a number (a synced one and an older one): the oldest wins, so the answer never flips between runs.
  const map = new Map<string, ProductRow>();
  for (const r of rows) if (r.sku && !map.has(r.sku)) map.set(r.sku, r);
  return map;
}

/** What the preview shows and the apply writes: computed from the released elements and the rules, then compared with what is in the database. */
export async function planItems(admin: SupabaseClient, tenantId: string, cfg: ElementItemConfig, elements: readonly ReleasedElement[]): Promise<Plan> {
  const { rows: unique, duplicates, noCode } = dedupeByCode(elements);
  const built = unique.flatMap((el) => { const spec = buildItem(el, cfg); return spec ? [{ el, spec }] : []; });

  const componentSkus = [...new Set(built.flatMap((b) => b.spec.lines.map((l) => l.sku)))];
  const compMap = await productsBySku(admin, tenantId, componentSkus);
  const existingMap = await productsBySku(admin, tenantId, built.map((b) => b.spec.sku));
  const parentIds = [...new Set([...existingMap.values()].map((p) => p.id))];

  const lineRows = await inChunks<{ id: string; parent_product_id: string; component_product_id: string; qty: number | string; uom: string | null; scrap_pct: number | string }>(parentIds, async (chunk) => {
    const { data } = await admin.from("product_bom_lines").select("id, parent_product_id, component_product_id, qty, uom, scrap_pct").eq("tenant_id", tenantId).in("parent_product_id", chunk);
    return (data ?? []) as never[];
  });
  const linesOf = new Map<string, ExistingLine[]>();
  for (const l of lineRows) {
    const list = linesOf.get(l.parent_product_id) ?? [];
    list.push({ id: l.id, component_id: l.component_product_id, qty: Number(l.qty), uom: l.uom, scrap_pct: Number(l.scrap_pct) });
    linesOf.set(l.parent_product_id, list);
  }

  // An item already linked to the ERP is the ERP's now: it is shown, never rewritten from here.
  const locked = new Set<string>();
  for (const l of await inChunks<{ object_id: string }>(parentIds, async (chunk) => {
    const { data } = await admin.from("connector_links").select("object_id").eq("tenant_id", tenantId).eq("connector_id", CONNECTOR_ID).eq("entity", "products").in("object_id", chunk);
    return (data ?? []) as { object_id: string }[];
  })) locked.add(l.object_id);

  let linkTablePending = false;
  const links = new Map<string, { route: RouteOut[] }>();
  const linkRes = await inChunks<{ sku: string; route: RouteOut[] }>(built.map((b) => b.spec.sku), async (chunk) => {
    const { data, error } = await admin.from("element_items").select("sku, route").eq("tenant_id", tenantId).in("sku", chunk);
    if (error) { if (isMissingSchema(error)) linkTablePending = true; return []; }
    return (data ?? []) as never[];
  });
  for (const l of linkRes) links.set(l.sku, { route: Array.isArray(l.route) ? l.route : [] });

  const rows: PlanRow[] = built.map(({ el, spec }) => {
    const existing = existingMap.get(spec.sku) ?? null;
    const write: PlanRow["write"] = [];
    const notIn: string[] = [];
    for (const l of spec.lines) {
      const c = compMap.get(l.sku);
      if (!c || c.id === existing?.id) { if (!c) notIn.push(l.sku); continue; }
      write.push({ ...l, component_id: c.id });
    }
    const desired: DesiredLine[] = write.map((l, i) => ({ component_id: l.component_id, qty: l.qty, uom: l.uom, scrap_pct: l.scrap_pct, sort_order: i }));
    const diff = diffBom(existing ? linesOf.get(existing.id) ?? [] : [], desired);
    // Without the link table the route cannot be compared, so it never forces an update on its own.
    const routeChanged = !linkTablePending && spec.route.length > 0 && !sameRoute(links.get(spec.sku)?.route, spec.route);
    let action: PlanAction = classify(spec, existing, diff, routeChanged);
    let note: string | null = null;
    if (existing && locked.has(existing.id)) { action = "locked"; note = "Already in the ERP: not changed from here"; }
    else if (action === "create") note = spec.lines.length === 0 ? "No components could be worked out" : null;
    return {
      spec, action, note, product_id: existing?.id ?? null, drawing_id: el.drawing_id, drawing_no: el.drawing_no, revision_id: el.revision_id, rev_label: el.rev_label,
      not_in_bpm: notIn, write, diff, route_changed: routeChanged,
    };
  });

  const count = (a: PlanAction) => rows.filter((r) => r.action === a).length;
  return {
    rows,
    counts: {
      elements: rows.length, create: count("create"), update: count("update"), unchanged: count("unchanged"), locked: count("locked"),
      bom_lines: rows.reduce((s, r) => s + r.write.length, 0), duplicates, no_code: noCode,
      attr_elements: unique.filter((e) => Object.keys(e.attrs ?? {}).length > 0).length,
    },
    types: summariseByType(rows),
    missing: missingComponents(rows),
    link_table_pending: linkTablePending,
  };
}

export type ApplyResult = {
  created: number; updated: number; unchanged: number; locked: number;
  bom_lines_added: number; bom_lines_changed: number; bom_lines_removed: number;
  /** Component lines left out because the component is not in the workspace or has no item number. */
  lines_left_out: number;
  failed: { sku: string; error: string }[];
  stopped_early: boolean;
};

export type ApplyOptions = { projectId: string; actorId: string | null; actorEmail: string | null; deadlineMs?: number; linkTablePending: boolean };

const num = (v: unknown) => Number(v);

/** Writes the plan. Safe to run again: a row that is already right is skipped, a row that differs is updated in place, nothing is added twice. */
export async function applyPlan(admin: SupabaseClient, tenantId: string, plan: Plan, opts: ApplyOptions): Promise<ApplyResult> {
  const res: ApplyResult = { created: 0, updated: 0, unchanged: 0, locked: 0, bom_lines_added: 0, bom_lines_changed: 0, bom_lines_removed: 0, lines_left_out: 0, failed: [], stopped_early: false };
  const changes: ChangeLogEntryParams[] = [];
  const deadline = Date.now() + (opts.deadlineMs ?? 45_000);

  for (const row of plan.rows) {
    const { spec } = row;
    res.lines_left_out += spec.left_out.filter((l) => l.kind === "needs_code").length + row.not_in_bpm.length;
    if (row.action === "locked") { res.locked++; continue; }
    if (row.action === "unchanged") { res.unchanged++; continue; }
    if (Date.now() > deadline) { res.stopped_early = true; break; }
    try {
      let productId = row.product_id;
      const kit = row.write.length > 0;
      if (row.action === "create") {
        // A second press, or a second person, may have made it since the preview: adopt it rather than add another.
        const again = await productsBySku(admin, tenantId, [spec.sku]);
        const found = again.get(spec.sku);
        if (found) productId = found.id;
        else {
          const { data, error } = await insertWithMasterRef<{ id: string }>(admin, "products", tenantId, {
            tenant_id: tenantId, name: spec.name, sku: spec.sku, category: spec.category, uom: spec.uom, status: "active", ...(kit ? { item_type: KIT_TYPE } : {}),
          }, "id");
          if (error || !data) throw new Error(error?.message ?? "Could not create the item");
          productId = data.id;
          res.created++;
          changes.push({ tenantId, objectType: "products", objectId: productId, objectLabel: spec.name, action: "create", actorId: opts.actorId, actorEmail: opts.actorEmail, changes: [{ field: "created from released drawing elements", from: null, to: `${row.drawing_no} rev ${row.rev_label}` }] });
        }
      } else if (productId) {
        const header = { name: spec.name, category: spec.category, uom: spec.uom, ...(kit ? { item_type: KIT_TYPE } : {}), updated_at: new Date().toISOString() };
        const { error } = await admin.from("products").update(header).eq("id", productId).eq("tenant_id", tenantId);
        if (error) throw new Error(error.message);
        res.updated++;
        changes.push({ tenantId, objectType: "products", objectId: productId, objectLabel: spec.name, action: "update", actorId: opts.actorId, actorEmail: opts.actorEmail, changes: [{ field: "updated from released drawing elements", from: null, to: `${row.drawing_no} rev ${row.rev_label}` }] });
      }
      if (!productId) throw new Error("The item could not be found");

      // The lines are read again here, not trusted from the preview: the diff is against what the database holds now.
      const { data: nowLines } = await admin.from("product_bom_lines").select("id, component_product_id, qty, uom, scrap_pct").eq("tenant_id", tenantId).eq("parent_product_id", productId);
      const existing: ExistingLine[] = ((nowLines ?? []) as { id: string; component_product_id: string; qty: number | string; uom: string | null; scrap_pct: number | string }[])
        .map((l) => ({ id: l.id, component_id: l.component_product_id, qty: num(l.qty), uom: l.uom, scrap_pct: num(l.scrap_pct) }));
      const desired: DesiredLine[] = row.write.filter((l) => l.component_id !== productId).map((l, i) => ({ component_id: l.component_id, qty: l.qty, uom: l.uom, scrap_pct: l.scrap_pct, sort_order: i }));
      const diff = diffBom(existing, desired);
      if (diff.remove.length) {
        const { error } = await admin.from("product_bom_lines").delete().eq("tenant_id", tenantId).eq("parent_product_id", productId).in("id", diff.remove);
        if (error) throw new Error(error.message);
        res.bom_lines_removed += diff.remove.length;
      }
      for (const u of diff.update) {
        const { error } = await admin.from("product_bom_lines").update({ qty: u.to.qty, uom: u.to.uom, scrap_pct: u.to.scrap_pct, sort_order: u.to.sort_order, updated_at: new Date().toISOString() }).eq("id", u.id).eq("tenant_id", tenantId);
        if (error) throw new Error(error.message);
        res.bom_lines_changed++;
      }
      if (diff.insert.length) {
        const { error } = await admin.from("product_bom_lines").insert(diff.insert.map((d) => ({
          tenant_id: tenantId, parent_product_id: productId, component_product_id: d.component_id, qty: d.qty, uom: d.uom, scrap_pct: d.scrap_pct, sort_order: d.sort_order,
        })));
        if (error) throw new Error(error.message);
        res.bom_lines_added += diff.insert.length;
      }

      if (!opts.linkTablePending) {
        const { error } = await admin.from("element_items").upsert({
          tenant_id: tenantId, product_id: productId, sku: spec.sku, project_id: opts.projectId, drawing_id: row.drawing_id, revision_id: row.revision_id,
          element_code: spec.sku, type_code: spec.type_code, pieces: spec.pieces, route: spec.route, left_out: spec.left_out, updated_at: new Date().toISOString(),
        }, { onConflict: "tenant_id,sku" });
        if (error && !isMissingSchema(error)) throw new Error(error.message);
      }
    } catch (e) {
      res.failed.push({ sku: spec.sku, error: (e as { message?: string }).message ?? "failed" });
    }
  }
  if (changes.length) await logChangeBatch(admin, changes);
  return res;
}

/** The plan as the Items tab shows it. */
export function buildPreview(plan: Plan, rules: { source: RuleSource; config: ElementItemConfig }): Preview {
  const rows: PreviewRow[] = plan.rows.slice(0, MAX_PREVIEW_ROWS).map((r) => ({
    sku: r.spec.sku, name: r.spec.name, type_code: r.spec.type_code, pieces: r.spec.pieces, drawing_no: r.drawing_no, rev_label: r.rev_label,
    action: r.action, note: r.note, components: r.write.length, left_out: r.spec.left_out.length + r.not_in_bpm.length,
    hours: Math.round(r.spec.route.reduce((t, o) => t + o.hours, 0) * 100) / 100,
  }));
  const sampleRow = plan.rows.find((r) => r.spec.lines.length > 0) ?? plan.rows[0] ?? null;
  const ops = new Map<string, { type_code: string; operation: string; total: number; elements: number }>();
  for (const r of plan.rows) {
    for (const o of r.spec.route) {
      const k = `${r.spec.type_code ?? "-"}\u0000${o.name}`;
      const cur = ops.get(k) ?? { type_code: r.spec.type_code ?? "-", operation: o.name, total: 0, elements: 0 };
      cur.total += o.hours; cur.elements++;
      ops.set(k, cur);
    }
  }
  return {
    available: true,
    rules: { source: rules.source === "none" ? "default" : rules.source, item_group: rules.config.item_group },
    counts: plan.counts,
    types: plan.types,
    missing: plan.missing,
    rows,
    truncated: plan.rows.length > rows.length,
    sample: sampleRow ? { sku: sampleRow.spec.sku, lines: sampleRow.spec.lines, left_out: sampleRow.spec.left_out, route: sampleRow.spec.route } : null,
    routes: [...ops.values()].map((o) => ({ type_code: o.type_code, operation: o.operation, hours_per_piece: Math.round((o.total / o.elements) * 10) / 10, elements: o.elements })).sort((a, b) => b.elements - a.elements),
    link_table_pending: plan.link_table_pending,
    no_schedule_columns: plan.counts.elements > 0 && plan.counts.attr_elements === 0 && rules.config.sets.some((s) => s.lines.some((l) => l.basis === "attr")),
  };
}
