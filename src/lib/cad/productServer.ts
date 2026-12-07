import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { insertWithMasterRef } from "@/lib/masterRef";
import { logChangeBatch, type ChangeLogEntryParams } from "@/lib/changeLog";
import { getAuthUser } from "@/lib/supabase-server";
import { loadRules, KIT_TYPE } from "@/lib/elementItems/server";
import { diffBom, type DesiredLine, type ExistingLine } from "@/lib/elementItems/plan";
import { isMissingSchema, type DrawingCtx, type Failure } from "@/lib/drawings/server";
import { loadProposal, needsProposalUpdate } from "@/lib/drawings/proposalStore";
import type { DrawingRow, RevisionRow } from "@/lib/drawings/types";
import { tickedConversions, tickedLines, type ProductProposal } from "./proposal";
import { revisionLocked } from "@/lib/drawings/foStateServer";
import { LOCK_REFUSAL } from "@/lib/drawings/foState";
import { editProposal } from "./proposalServer";
import type { CadMappingConfig } from "./config";

// "Accept and create in BPMSquare": the ticked part of an accepted proposal becomes ONE finished product (item number = the drawing number, so the
// drawing is the item and a second press or a later revision updates it) with its ticked bill of materials lines. Only ticked lines are written; the
// lines already on the product that are not ticked are removed, so what the push reads is exactly what was ticked. Nothing here talks to the ERP.
// Every query names the tenant. The components are the workspace's own products, found by item number.

type Out<T> = ({ ok: true } & T) | ({ ok: false } & Failure);
const fail = (status: number, error: string): { ok: false } & Failure => ({ ok: false, status, error });

const CONNECTOR_ID = "dynamics365";
const IN_CHUNK = 100;

export type LeftOut = { sku: string; label: string; reason: string };
export type ProductOutcome = {
  product_id: string;
  sku: string;
  created: boolean;
  updated: boolean;
  /** Linked to the ERP already: shown, never rewritten from here. */
  locked: boolean;
  lines_written: number;
  lines_removed: number;
  left_out: LeftOut[];
  /** Pieces to produce, from the ticked production quantity (1 when it is not ticked). */
  pieces: number;
  project_id: string | null;
};

type ProductRow = { id: string; sku: string | null; name: string | null; category: string | null; uom: string | null; custom_data: Record<string, unknown> | null };

async function productsBySku(admin: SupabaseClient, tenantId: string, skus: readonly string[]): Promise<Map<string, ProductRow>> {
  const map = new Map<string, ProductRow>();
  for (let i = 0; i < skus.length; i += IN_CHUNK) {
    const { data } = await admin.from("products").select("id, sku, name, category, uom, custom_data").eq("tenant_id", tenantId).in("sku", skus.slice(i, i + IN_CHUNK)).order("created_at", { ascending: true });
    // Two products with one number (a synced one and an older one): the oldest wins, so the answer never flips between runs.
    for (const r of (data ?? []) as ProductRow[]) if (r.sku && !map.has(r.sku)) map.set(r.sku, r);
  }
  return map;
}

const productName = (drawing: Pick<DrawingRow, "title">, base: string): string => (drawing.title?.trim() ? `${base} ${drawing.title.trim()}` : base).slice(0, 200);

async function verifiedProject(admin: SupabaseClient, tenantId: string, projectId: string | null): Promise<string | null> {
  if (!projectId) return null;
  const { data } = await admin.from("contract_projects").select("id").eq("id", projectId).eq("tenant_id", tenantId).maybeSingle();
  return data ? projectId : null;
}

async function isErpLinked(admin: SupabaseClient, tenantId: string, productId: string): Promise<boolean> {
  const { data } = await admin.from("connector_links").select("id").eq("tenant_id", tenantId).eq("connector_id", CONNECTOR_ID).eq("entity", "products").eq("object_id", productId).limit(1);
  return ((data ?? []) as unknown[]).length > 0;
}

export async function createProductFromProposal(ctx: DrawingCtx, drawing: DrawingRow, rev: RevisionRow, cfg: CadMappingConfig): Promise<Out<{ outcome: ProductOutcome; proposal: ProductProposal }>> {
  const { admin, tenantId } = ctx;
  if (rev.status !== "draft") return fail(409, "Only a draft revision can create the product. Open the draft revision of this drawing");
  if (await revisionLocked(admin, tenantId, rev.id)) return fail(409, LOCK_REFUSAL);
  let loaded = await loadProposal(admin, tenantId, rev.id);
  if (loaded.kind === "pending") return { ok: false, ...needsProposalUpdate() };
  if (loaded.kind !== "ok") return fail(404, "There is no proposal on this revision yet. Read the sheet first");
  if (!loaded.stored.proposal.accepted) {
    const done = await editProposal(ctx, drawing, rev, cfg, { accept: true });
    if (!done.ok) return done;
    loaded = await loadProposal(admin, tenantId, rev.id);
    if (loaded.kind !== "ok") return fail(404, "The proposal could not be read back");
  }
  const proposal = loaded.stored.proposal;
  const sku = proposal.base;

  const rules = await loadRules(admin, tenantId);
  if (!rules.config) return fail(422, "This workspace has no item group for new items yet. Set the rules of Create items and BOM first");
  const rule = rules.config;

  const ticked = tickedLines(proposal);
  const pieces = proposal.ticks?.includes("spec.required_qty") && proposal.spec.required_qty ? proposal.spec.required_qty.value : 1;

  const wanted = [...new Set([sku, ...ticked.map((l) => l.sku as string)])];
  const found = await productsBySku(admin, tenantId, wanted);
  const existing = found.get(sku) ?? null;
  const projectId = await verifiedProject(admin, tenantId, drawing.project_id);

  if (existing && (await isErpLinked(admin, tenantId, existing.id))) {
    return { ok: true, proposal, outcome: { product_id: existing.id, sku, created: false, updated: false, locked: true, lines_written: 0, lines_removed: 0, left_out: [], pieces, project_id: projectId } };
  }

  const left: LeftOut[] = [];
  const desired: DesiredLine[] = [];
  for (const l of ticked) {
    const c = found.get(l.sku as string);
    if (!c) { left.push({ sku: l.sku as string, label: l.label, reason: "This item is not in BPMSquare yet. Bring the item list in from the ERP, then accept again" }); continue; }
    if (c.id === existing?.id || l.sku === sku) continue;
    desired.push({ component_id: c.id, qty: l.bom_qty as number, uom: l.bom_uom ?? l.unit, scrap_pct: 0, sort_order: desired.length });
  }

  const actorId = (await getAuthUser())?.id ?? ctx.userId;
  const changes: ChangeLogEntryParams[] = [];
  const name = productName(drawing, sku);
  const has = (k: string) => proposal.ticks?.includes(k) === true;
  const custom = {
    ...(existing?.custom_data ?? {}),
    ...(projectId ? { project_id: projectId } : {}),
    // The unit conversions a person ticked (1 piece = factor of the unit); the push sends the kinds the workspace has switched on.
    fo_conversions: tickedConversions(proposal).map((c) => ({ kind: c.id, factor: c.factor })),
    cad: {
      drawing_id: drawing.id, revision_id: rev.id, drawing_no: drawing.drawing_no, rev_label: rev.rev_label,
      volume_m3: has("spec.volume_m3") ? proposal.spec.volume_m3?.value ?? null : null,
      area_m2: has("spec.area_m2") ? proposal.spec.area_m2?.value ?? null : null,
      weight_t: has("spec.weight_t") ? proposal.spec.weight_t?.value ?? null : null,
      required_qty: pieces,
    },
  };

  let productId = existing?.id ?? null;
  let created = false;
  let updated = false;
  if (!productId) {
    const { data, error } = await insertWithMasterRef<{ id: string }>(admin, "products", tenantId, {
      tenant_id: tenantId, name, sku, category: rule.item_group, uom: rule.uom, status: "active", custom_data: custom, ...(desired.length ? { item_type: KIT_TYPE } : {}),
    }, "id");
    if (error || !data) return fail(500, "The product could not be created");
    productId = data.id;
    created = true;
    changes.push({ tenantId, objectType: "products", objectId: productId, objectLabel: name, action: "create", actorId, actorEmail: null, changes: [{ field: "created from the accepted drawing", from: null, to: `${drawing.drawing_no} rev ${rev.rev_label}` }] });
  } else {
    const { error } = await admin.from("products").update({ name, category: rule.item_group, uom: rule.uom, custom_data: custom, ...(desired.length ? { item_type: KIT_TYPE } : {}), updated_at: new Date().toISOString() }).eq("id", productId).eq("tenant_id", tenantId);
    if (error) return fail(500, "The product could not be updated");
    updated = true;
    changes.push({ tenantId, objectType: "products", objectId: productId, objectLabel: name, action: "update", actorId, actorEmail: null, changes: [{ field: "updated from the accepted drawing", from: null, to: `${drawing.drawing_no} rev ${rev.rev_label}` }] });
  }

  // The lines are read again here: the diff is against what the database holds now, and the lines left over are the ones not ticked.
  const { data: nowLines } = await admin.from("product_bom_lines").select("id, component_product_id, qty, uom, scrap_pct").eq("tenant_id", tenantId).eq("parent_product_id", productId);
  const have: ExistingLine[] = ((nowLines ?? []) as { id: string; component_product_id: string; qty: number | string; uom: string | null; scrap_pct: number | string }[])
    .map((l) => ({ id: l.id, component_id: l.component_product_id, qty: Number(l.qty), uom: l.uom, scrap_pct: Number(l.scrap_pct) }));
  const diff = diffBom(have, desired);
  if (diff.remove.length) {
    const { error } = await admin.from("product_bom_lines").delete().eq("tenant_id", tenantId).eq("parent_product_id", productId).in("id", diff.remove);
    if (error) return fail(500, "The bill of materials could not be updated");
  }
  for (const u of diff.update) {
    const { error } = await admin.from("product_bom_lines").update({ qty: u.to.qty, uom: u.to.uom, scrap_pct: u.to.scrap_pct, sort_order: u.to.sort_order, updated_at: new Date().toISOString() }).eq("id", u.id).eq("tenant_id", tenantId);
    if (error) return fail(500, "The bill of materials could not be updated");
  }
  if (diff.insert.length) {
    const { error } = await admin.from("product_bom_lines").insert(diff.insert.map((d) => ({ tenant_id: tenantId, parent_product_id: productId, component_product_id: d.component_id, qty: d.qty, uom: d.uom, scrap_pct: d.scrap_pct, sort_order: d.sort_order })));
    if (error) return fail(500, "The bill of materials could not be updated");
  }
  if (diff.insert.length + diff.update.length + diff.remove.length > 0) {
    changes.push({ tenantId, objectType: "products", objectId: productId, objectLabel: name, action: "update", actorId, actorEmail: null, changes: [{ field: "bill of materials from the accepted drawing", from: `${have.length} lines`, to: `${desired.length} ticked lines` }] });
  }

  // The link to the drawing and its project, which lets the project's own push find the item. Without migration 0267 the product still carries
  // the project in its custom data, which the push also reads.
  const link = await admin.from("element_items").upsert({
    tenant_id: tenantId, product_id: productId, sku, project_id: projectId, drawing_id: drawing.id, revision_id: rev.id, element_code: sku, type_code: proposal.type, pieces, updated_at: new Date().toISOString(),
  }, { onConflict: "tenant_id,sku" });
  if (link.error && !isMissingSchema(link.error)) return fail(500, "The product was written but its link to the drawing was not");

  if (changes.length) await logChangeBatch(admin, changes);
  return {
    ok: true, proposal,
    outcome: { product_id: productId, sku, created, updated, locked: false, lines_written: desired.length, lines_removed: diff.remove.length, left_out: left, pieces, project_id: projectId },
  };
}

// ── What the Send tab shows about the product ──────────────────────────────────────────────────────────────────────

export type ProductState = {
  product: { id: string; sku: string; name: string; category: string | null; uom: string | null; made_from_this_drawing: boolean; lines: { sku: string; name: string; qty: number; uom: string | null }[] } | null;
  /** Linked to the ERP: sent, or pulled from it. */
  erp_linked: boolean;
  /** What an earlier send recorded. */
  sent: { item_number: string | null; bom_id: string | null; at: string | null } | null;
};

export async function productStateOf(ctx: DrawingCtx, drawing: DrawingRow, base: string): Promise<ProductState> {
  const { admin, tenantId } = ctx;
  const p = (await productsBySku(admin, tenantId, [base])).get(base) ?? null;
  if (!p) return { product: null, erp_linked: false, sent: null };
  const { data: lineRows } = await admin.from("product_bom_lines").select("component_product_id, qty, uom, sort_order").eq("tenant_id", tenantId).eq("parent_product_id", p.id).order("sort_order", { ascending: true });
  const lr = (lineRows ?? []) as { component_product_id: string; qty: number | string; uom: string | null }[];
  const comps = new Map<string, { sku: string | null; name: string | null }>();
  if (lr.length) {
    const { data } = await admin.from("products").select("id, sku, name").eq("tenant_id", tenantId).in("id", lr.map((l) => l.component_product_id));
    for (const c of (data ?? []) as { id: string; sku: string | null; name: string | null }[]) comps.set(c.id, c);
  }
  const { data: links } = await admin.from("connector_links").select("entity, external_key, synced_at").eq("tenant_id", tenantId).eq("connector_id", CONNECTOR_ID).in("entity", ["products", "item_push_item", "item_push_bom"]).eq("object_id", p.id);
  const ls = (links ?? []) as { entity: string; external_key: string | null; synced_at: string | null }[];
  const item = ls.find((l) => l.entity === "item_push_item");
  const bom = ls.find((l) => l.entity === "item_push_bom");
  const cad = (p.custom_data?.cad ?? null) as { drawing_id?: string } | null;
  return {
    product: {
      id: p.id, sku: base, name: p.name ?? base, category: p.category, uom: p.uom, made_from_this_drawing: cad?.drawing_id === drawing.id,
      lines: lr.map((l) => ({ sku: comps.get(l.component_product_id)?.sku ?? "", name: comps.get(l.component_product_id)?.name ?? "", qty: Number(l.qty), uom: l.uom })),
    },
    erp_linked: ls.length > 0,
    sent: item || bom ? { item_number: item?.external_key ?? null, bom_id: bom?.external_key ?? null, at: item?.synced_at ?? bom?.synced_at ?? null } : null,
  };
}

export type Selection = { ok: true; productId: string; allow: string[]; inSync: boolean } | { ok: false; error: string };

const near = (a: number, b: number): boolean => Math.abs(a - b) <= Math.max(1e-6, Math.abs(a) * 1e-6);

/** The product made from this drawing and the component product ids of the ticked lines, all found inside this workspace: what the push is given.
 *  inSync says the product's own lines are exactly the ticked ones (a tick changed after the product was made means it is not). */
export async function sendSelection(admin: SupabaseClient, tenantId: string, drawing: Pick<DrawingRow, "id">, proposal: ProductProposal): Promise<Selection> {
  const ticked = tickedLines(proposal);
  const found = await productsBySku(admin, tenantId, [...new Set([proposal.base, ...ticked.map((l) => l.sku as string)])]);
  const p = found.get(proposal.base);
  if (!p) return { ok: false, error: "The product is not in BPMSquare yet. Use \"Accept and create\" first" };
  if ((p.custom_data?.cad as { drawing_id?: string } | undefined)?.drawing_id !== drawing.id) return { ok: false, error: "A different product already has this number. It was not made from this drawing, so it is not sent from here" };
  const want = new Map<string, number>();
  for (const l of ticked) { const c = found.get(l.sku as string); if (c && c.id !== p.id) want.set(c.id, l.bom_qty as number); }
  const { data } = await admin.from("product_bom_lines").select("component_product_id, qty").eq("tenant_id", tenantId).eq("parent_product_id", p.id);
  const have = new Map(((data ?? []) as { component_product_id: string; qty: number | string }[]).map((l) => [l.component_product_id, Number(l.qty)]));
  const inSync = have.size === want.size && [...want].every(([id, q]) => have.has(id) && near(have.get(id) as number, q));
  return { ok: true, productId: p.id, allow: [...want.keys()], inSync };
}
