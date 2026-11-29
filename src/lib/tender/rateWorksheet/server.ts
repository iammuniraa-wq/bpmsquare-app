import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireTenantUser, getAuthUser } from "@/lib/supabase-server";
import { tenantHasFeature } from "@/lib/tenant";
import { logChange } from "@/lib/changeLog";
import { isMissingSchema } from "@/lib/tender/server";
import { pricesLockText } from "@/lib/tender/closedPrices";
import { defaultMarkupPct } from "@/lib/tender/boq/price";
import { bundles, type BoqRequest, type LineBundle } from "@/lib/tender/boq/server";
import { insertEstimate, loadEstimate, loadTenantMeta, refreshTotals } from "@/lib/estimator/server";
import { searchCatalogue } from "@/lib/estimator/catalogue";
import { applyLinks, loadLinesFor, loadLinks, openEstimatesRequest, PENDING_ESTIMATES, type EstimatesRequest, type Failure, type LinkRow } from "@/lib/tender/estimates/server";
import { costPerUnit, isLinkStale, isUuid, outputCost } from "@/lib/tender/estimates/rules";
import {
  buildLines, cleanOverhead, cleanRows, DEFAULT_OVERHEAD_PCT, groupForItemType, priceFromTotal, rowsFromLines, worksheetMeta, worksheetName,
  type WsGroup, type WsMeta, type WsRow,
} from "./rules";

// Server side of the rate worksheet (docs/design/rate-worksheet.md). No table of its own: a worksheet is a tender estimate with no
// template whose custom_data names the BOQ line, and it prices that line through the existing estimate link (estimates/server.ts
// applyLinks). Every query is on the service-role client with its own tenant_id filter; every id from a request is looked up in the
// caller's workspace and deal before it is used.
//
// The one door is openWorksheetRequest(): the platform-admin flag `rate_worksheet` (read before any other table), then the door of
// every tender estimate route (gcc_tender + pipeline, the Pipeline view or edit, a tender deal of THIS workspace, the estimator module
// and the Estimates view or create). Any miss is the same 404.

const NOT_FOUND = { ok: false as const, status: 404, error: "Not found" };

export async function openWorksheetRequest(opportunityId: string, mode: "view" | "write"): Promise<{ ok: true; req: EstimatesRequest } | ({ ok: false } & Failure)> {
  let ctx;
  try {
    ctx = await requireTenantUser();
  } catch (e: unknown) {
    const err = e as { status?: number; message?: string };
    return { ok: false, status: err.status ?? 401, error: err.message ?? "Unauthorized" };
  }
  if (!(await tenantHasFeature(ctx.supabase, ctx.tenantId, "rate_worksheet"))) return NOT_FOUND;
  return openEstimatesRequest(opportunityId, mode === "write" ? "create" : "view");
}

// ── Reading ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

type WsEstimate = { id: string; ref: string | null; name: string; updated_at: string; standard_quote_id: string | null; opportunity_id: string | null; custom_data: Record<string, unknown> | null; meta: WsMeta };
const EST_COLS = "id, ref, name, template_id, opportunity_id, standard_quote_id, custom_data, created_at, updated_at";

function toWsEstimate(r: Record<string, unknown>): WsEstimate | null {
  const meta = worksheetMeta(r.custom_data);
  if (!meta || r.template_id) return null;
  return {
    id: String(r.id), ref: (r.ref as string | null) ?? null, name: String(r.name ?? ""), updated_at: String(r.updated_at ?? ""),
    standard_quote_id: (r.standard_quote_id as string | null) ?? null, opportunity_id: (r.opportunity_id as string | null) ?? null,
    custom_data: r.custom_data && typeof r.custom_data === "object" ? (r.custom_data as Record<string, unknown>) : null, meta,
  };
}

/** The worksheets of one deal (oldest first). `pending` = the estimate tables or the deal column are not there yet. */
async function dealWorksheets(admin: SupabaseClient, tenantId: string, oppId: string): Promise<{ rows: WsEstimate[]; pending: boolean }> {
  const { data, error } = await admin.from("estimates").select(EST_COLS).eq("tenant_id", tenantId).eq("opportunity_id", oppId).order("created_at", { ascending: true }).limit(1000);
  if (error) return { rows: [], pending: isMissingSchema(error) };
  return { rows: ((data ?? []) as Record<string, unknown>[]).map(toWsEstimate).filter((x): x is WsEstimate => !!x), pending: false };
}

async function loadConfig(admin: SupabaseClient, tenantId: string): Promise<Record<string, unknown>> {
  const { data } = await admin.from("tenants").select("config").eq("id", tenantId).maybeSingle();
  return ((data?.config ?? {}) as Record<string, unknown>) ?? {};
}

export type WorksheetState = {
  deal: { id: string; ref: string | null; title: string };
  currency: string | null;
  line: {
    boq_id: string; item_no: string | null; description: string; qty: number; uom: string | null; rate: number; amount: number;
    unit_cost: number | null; markup_pct: number; discount_pct: number; price_source: string | null; price_source_ref: string | null;
  };
  worksheet: null | { estimate_id: string; ref: string | null; name: string; updated_at: string; overhead_pct: number; saved_for_qty: number; rows: WsRow[] };
  /** How the worksheet stands against the BOQ line: not applied yet, applied and current, or changed since it priced the line. */
  link: null | { id: string; applied: boolean; stale: boolean; applied_cost: number | null };
  /** Another estimate prices this line: the worksheet is not applied on top of it. */
  other_estimates: string[];
  /** Why prices cannot change (a won or lost tender), else null. */
  locked: string | null;
  can_edit: boolean;
  default_overhead_pct: number;
};

type Loaded = { ok: true; state: WorksheetState; item: LineBundle; estimate: WsEstimate | null; links: LinkRow[] } | ({ ok: false } & Failure);

async function load(r: EstimatesRequest, boqId: string, canEdit: boolean): Promise<Loaded> {
  const { admin, tenantId, opp } = r;
  if (!isUuid(boqId)) return { ok: false, status: 404, error: "Line not found" };
  const b = await bundles(r as unknown as BoqRequest, boqId.toLowerCase());
  const item = b?.items[0];
  if (!item) return { ok: false, status: 404, error: "Line not found" };
  const [sheets, links, config, meta] = await Promise.all([dealWorksheets(admin, tenantId, opp.id), loadLinks(admin, tenantId, opp.id, [item.boq.id]), loadConfig(admin, tenantId), loadTenantMeta(tenantId)]);
  if (sheets.pending || links.pending) return { ok: false, status: 503, error: PENDING_ESTIMATES };
  const estimate = sheets.rows.find((e) => e.meta.boq_line_id === item.boq.id.toLowerCase()) ?? null;
  const qty = Number(item.line.qty);
  const markup = item.boq.markup_pct ?? defaultMarkupPct(config as Parameters<typeof defaultMarkupPct>[0]);

  let worksheet: WorksheetState["worksheet"] = null;
  let link: WorksheetState["link"] = null;
  if (estimate) {
    const lines = (await loadLinesFor(admin, tenantId, [estimate.id])).get(estimate.id) ?? [];
    worksheet = {
      estimate_id: estimate.id, ref: estimate.ref, name: estimate.name, updated_at: estimate.updated_at, overhead_pct: estimate.meta.overhead_pct,
      saved_for_qty: estimate.meta.boq_qty, rows: rowsFromLines(lines, estimate.meta.boq_qty),
    };
    const mine = links.rows.find((l) => l.estimate_id === estimate.id);
    if (mine) {
      const out = outputCost({ kind: "total" }, lines, null);
      const now = out && qty > 0 ? costPerUnit({ basis: mine.basis, out, boqQty: qty, sharePct: mine.share_pct }) : null;
      const moved = !!mine.applied_at && mine.applied_cost != null && !!now && now.ok && Math.abs(now.perUnit - mine.applied_cost) > 0.00005;
      link = { id: mine.id, applied: !!mine.applied_at, stale: !!mine.applied_at && (isLinkStale(mine, estimate.updated_at) || moved), applied_cost: mine.applied_cost };
    }
  }
  const others = links.rows.filter((l) => l.estimate_id !== estimate?.id);
  let otherNames: string[] = [];
  if (others.length > 0) {
    const { data } = await admin.from("estimates").select("id, ref, name").eq("tenant_id", tenantId).eq("opportunity_id", opp.id).in("id", [...new Set(others.map((l) => l.estimate_id))]);
    otherNames = ((data ?? []) as { ref: string | null; name: string }[]).map((e) => e.ref ?? e.name);
    if (otherNames.length === 0) otherNames = ["another estimate"];
  }
  const locked = pricesLockText(opp.outcome);
  return {
    ok: true, item, estimate, links: links.rows,
    state: {
      deal: { id: opp.id, ref: opp.ref ?? null, title: opp.title },
      currency: meta.currency,
      line: {
        boq_id: item.boq.id, item_no: item.boq.item_no, description: item.line.description, qty, uom: item.boq.file_uom ?? item.line.uom ?? null,
        rate: Number(item.line.rate), amount: Number(item.line.amount), unit_cost: item.boq.unit_cost, markup_pct: Number(markup), discount_pct: Number(item.line.discount_pct ?? 0),
        price_source: item.boq.price_source, price_source_ref: item.boq.price_source_ref,
      },
      worksheet, link, other_estimates: otherNames, locked, can_edit: canEdit && !locked && !estimate?.standard_quote_id,
      default_overhead_pct: DEFAULT_OVERHEAD_PCT,
    },
  };
}

export async function worksheetState(r: EstimatesRequest, boqId: string): Promise<({ ok: true; state: WorksheetState }) | ({ ok: false } & Failure)> {
  const out = await load(r, boqId, r.canCreateEstimates);
  return out.ok ? { ok: true, state: out.state } : out;
}

// ── Saving ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

const label = (item: LineBundle) => `${item.boq.item_no ?? `row ${item.boq.row_no}`} ${item.line.description}`.trim().slice(0, 80);

/** Every library resource a save names must be a product of THIS workspace. */
async function foreignProduct(admin: SupabaseClient, tenantId: string, rows: readonly WsRow[]): Promise<boolean> {
  const ids = [...new Set(rows.map((r) => r.product_id).filter((x): x is string => !!x))];
  if (ids.length === 0) return false;
  const found = new Set<string>();
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await admin.from("products").select("id").eq("tenant_id", tenantId).in("id", ids.slice(i, i + 100));
    if (error) return true;
    for (const p of (data ?? []) as { id: string }[]) found.add(String(p.id).toLowerCase());
  }
  return ids.some((id) => !found.has(id));
}

export type SaveBody = { rows?: unknown; overhead_pct?: unknown; updated_at?: unknown };

/**
 * Save the worksheet of one BOQ line: the first save makes the estimate, later saves replace its lines. Nothing is priced here; a
 * worksheet that already prices the line is then "changed since" (its updated_at moved), which the BOQ shows as a line to re-price.
 */
export async function saveWorksheet(r: EstimatesRequest, boqId: string, body: SaveBody): Promise<({ ok: true; state: WorksheetState; created: boolean }) | ({ ok: false } & Failure)> {
  const { admin, tenantId, opp, userId } = r;
  const lock = pricesLockText(opp.outcome);
  if (lock) return { ok: false, status: 409, error: lock };
  const cur = await load(r, boqId, true);
  if (!cur.ok) return cur;
  const { item, estimate } = cur;
  const qty = Number(item.line.qty);
  if (!(qty > 0)) return { ok: false, status: 422, error: "The line has no quantity to build a rate for" };
  if (estimate?.standard_quote_id) return { ok: false, status: 409, error: "This worksheet has been quoted and can no longer change" };

  const cleaned = cleanRows(body.rows);
  if (!cleaned.ok) return { ok: false, status: 422, error: cleaned.error };
  if (cleaned.rows.length === 0) return { ok: false, status: 422, error: "Add at least one resource" };
  const overhead = cleanOverhead(body.overhead_pct ?? DEFAULT_OVERHEAD_PCT);
  if (overhead === null) return { ok: false, status: 422, error: "Overhead must be a number from 0 to 100" };
  const built = buildLines(cleaned.rows, overhead, qty);
  if (!built.ok) return { ok: false, status: 422, error: built.error };
  if (await foreignProduct(admin, tenantId, cleaned.rows)) return { ok: false, status: 422, error: "A resource is not in this workspace's library" };
  if (estimate && typeof body.updated_at === "string" && body.updated_at && body.updated_at !== estimate.updated_at) {
    return { ok: false, status: 409, error: "Someone else saved this worksheet a moment ago. Reload and look again." };
  }

  const meta: WsMeta = { v: 1, boq_line_id: item.boq.id.toLowerCase(), overhead_pct: overhead, boq_qty: qty };
  const user = await getAuthUser();
  let estimateId = estimate?.id ?? null;
  let ref = estimate?.ref ?? null;
  if (!estimateId) {
    const tenantMeta = await loadTenantMeta(tenantId);
    const made = await insertEstimate(admin, tenantId, {
      tenant_id: tenantId, name: worksheetName({ item_no: item.boq.item_no, description: item.line.description }), account_id: opp.account_id ?? null,
      template_id: null, template_version: null, status: "draft", params: {}, currency: tenantMeta.currency, margin_pct: 0,
      notes: `Rate worksheet for BOQ line ${label(item)}: ${qty}${item.boq.file_uom ?? item.line.uom ? ` ${item.boq.file_uom ?? item.line.uom}` : ""}.`,
      custom_data: { rate_worksheet: meta }, created_by: userId, opportunity_id: opp.id,
    });
    if (made.error || !made.data) {
      const pending = isMissingSchema(made.error);
      return { ok: false, status: pending ? 503 : 500, error: pending ? PENDING_ESTIMATES : made.error?.message ?? "The worksheet could not be made" };
    }
    estimateId = String((made.data as { id: string }).id);
    ref = ((made.data as { ref?: string | null }).ref as string | null) ?? null;
  }

  // New lines first, old lines after: a failed insert leaves the stored worksheet as it was, and a failed clean-up takes the new lines
  // back out, so the cost is never counted twice.
  const old = await admin.from("estimate_lines").select("id").eq("tenant_id", tenantId).eq("estimate_id", estimateId);
  if (old.error) return { ok: false, status: 500, error: old.error.message };
  const oldIds = ((old.data ?? []) as { id: string }[]).map((x) => x.id);
  const ins = await admin.from("estimate_lines").insert(built.lines.map((l) => ({ ...l, tenant_id: tenantId, estimate_id: estimateId }))).select("id");
  if (ins.error) {
    if (!estimate) await admin.from("estimates").delete().eq("id", estimateId).eq("tenant_id", tenantId);
    return { ok: false, status: 500, error: ins.error.message };
  }
  if (oldIds.length > 0) {
    const del = await admin.from("estimate_lines").delete().eq("tenant_id", tenantId).eq("estimate_id", estimateId).in("id", oldIds);
    if (del.error) {
      const newIds = ((ins.data ?? []) as { id: string }[]).map((x) => x.id);
      if (newIds.length > 0) await admin.from("estimate_lines").delete().eq("tenant_id", tenantId).eq("estimate_id", estimateId).in("id", newIds);
      return { ok: false, status: 500, error: del.error.message };
    }
  }
  const up = await admin.from("estimates").update({ custom_data: { ...(estimate?.custom_data ?? {}), rate_worksheet: meta }, margin_pct: 0 }).eq("id", estimateId).eq("tenant_id", tenantId).eq("opportunity_id", opp.id);
  if (up.error) return { ok: false, status: 500, error: up.error.message };
  const fresh = await loadEstimate(admin, tenantId, estimateId);
  if (fresh.data) await refreshTotals(admin, tenantId, fresh.data);

  const before = estimate ? cur.state.worksheet : null;
  await logChange(admin, {
    tenantId, objectType: "estimates", objectId: estimateId, objectLabel: ref ?? worksheetName({ item_no: item.boq.item_no, description: item.line.description }),
    action: estimate ? "update" : "create", actorId: user?.id ?? userId, actorEmail: user?.email ?? null,
    changes: [
      { field: `Rate worksheet cost, ${label(item)}`, from: before ? buildCost(before.rows, before.overhead_pct, before.saved_for_qty) : null, to: built.total },
      { field: "Resources", from: before ? before.rows.length : null, to: cleaned.rows.length },
      { field: "Overhead %", from: before ? before.overhead_pct : null, to: overhead },
    ],
  });
  if (!estimate) {
    await logChange(admin, {
      tenantId, objectType: "opportunity_tenders", objectId: opp.id, objectLabel: `${opp.ref ?? ""} ${opp.title}`.trim(), action: "update",
      actorId: user?.id ?? userId, actorEmail: user?.email ?? null, changes: [{ field: `Rate worksheet started, ${label(item)}`, from: null, to: ref ?? estimateId }],
    });
  }
  const after = await load(r, boqId, true);
  if (!after.ok) return after;
  return { ok: true, state: after.state, created: !estimate };
}

function buildCost(rows: readonly WsRow[], overheadPct: number, qty: number): number | null {
  const b = buildLines(rows, overheadPct, qty);
  return b.ok ? b.total : null;
}

// ── Applying ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

export type ApplyOut = { ok: true; state: WorksheetState; cost: number; rate: number } | ({ ok: false } & Failure);

/**
 * Price the BOQ line from its saved worksheet, through the existing guarded path (applyLinks: the whole estimate, spread over the BOQ
 * quantity, at the BOQ line's own markup). Refused when the tender is closed, when the worksheet was saved for another quantity than
 * the line now has, and when another estimate already prices the line (its cost would be added to this one).
 */
export async function applyWorksheet(r: EstimatesRequest, boqId: string): Promise<ApplyOut> {
  const lock = pricesLockText(r.opp.outcome);
  if (lock) return { ok: false, status: 409, error: lock };
  const cur = await load(r, boqId, true);
  if (!cur.ok) return cur;
  const { item, estimate, state } = cur;
  if (!estimate || !state.worksheet) return { ok: false, status: 404, error: "Save the worksheet first" };
  const qty = Number(item.line.qty);
  if (!(qty > 0)) return { ok: false, status: 422, error: "The line has no quantity to build a rate for" };
  if (Math.abs(estimate.meta.boq_qty - qty) > 0.0005) {
    return { ok: false, status: 409, error: `The BOQ quantity is now ${qty}; the worksheet was saved for ${estimate.meta.boq_qty}. Save the worksheet again, then apply it.` };
  }
  if (state.other_estimates.length > 0) {
    return { ok: false, status: 409, error: `This line is already priced from ${state.other_estimates.join(", ")}. Unlink it in the BOQ row first.` };
  }
  const expected = priceFromTotal(buildCost(state.worksheet.rows, state.worksheet.overhead_pct, qty) ?? 0, qty, state.line.markup_pct, state.line.discount_pct);
  if (!expected.ok) return { ok: false, status: 422, error: expected.reason };

  const out = await applyLinks(r, [{ boq_id: item.boq.id, estimate_id: estimate.id, output: "total", basis: "total", share_pct: 100 }]);
  if (!out.ok) return out;
  const done = out.repriced.find((x) => x.boq_id === item.boq.id);
  if (!done) return { ok: false, status: 422, error: out.failed[0]?.reason ?? "The line could not be priced" };
  const after = await load(r, boqId, true);
  if (!after.ok) return after;
  return { ok: true, state: after.state, cost: done.cost, rate: done.to_rate };
}

// ── Copy from another worksheet ──────────────────────────────────────────────────────────────────────────────────────────

export type WorksheetListItem = { estimate_id: string; ref: string | null; name: string; deal: string | null; this_deal: boolean };

/** The saved worksheets of THIS workspace (any tender), newest first, optionally narrowed by text. */
export async function listWorksheets(r: EstimatesRequest, q: string, exceptEstimateId?: string | null): Promise<WorksheetListItem[]> {
  const { admin, tenantId, opp } = r;
  const { data, error } = await admin.from("estimates").select(EST_COLS).eq("tenant_id", tenantId).order("created_at", { ascending: false }).limit(1000);
  if (error) return [];
  const sheets = ((data ?? []) as Record<string, unknown>[]).map(toWsEstimate).filter((x): x is WsEstimate => !!x && x.id !== exceptEstimateId && !!x.opportunity_id);
  const term = q.trim().toLowerCase().slice(0, 60);
  const hit = sheets.filter((s) => !term || s.name.toLowerCase().includes(term) || (s.ref ?? "").toLowerCase().includes(term)).slice(0, 50);
  const dealIds = [...new Set(hit.map((s) => s.opportunity_id).filter((x): x is string => !!x))];
  const deals = new Map<string, string>();
  if (dealIds.length > 0) {
    const d = await admin.from("opportunities").select("id, ref, title").eq("tenant_id", tenantId).in("id", dealIds);
    for (const o of ((d.error ? [] : d.data ?? []) as { id: string; ref: string | null; title: string }[])) deals.set(o.id, [o.ref, o.title].filter(Boolean).join(" · "));
  }
  return hit.map((s) => ({ estimate_id: s.id, ref: s.ref, name: s.name, deal: s.opportunity_id ? deals.get(s.opportunity_id) ?? null : null, this_deal: s.opportunity_id === opp.id }));
}

/** The rows of one saved worksheet of THIS workspace, per unit, to copy. Null for anything else (another workspace, not a worksheet). */
export async function worksheetRows(r: EstimatesRequest, estimateId: string): Promise<{ rows: WsRow[]; overhead_pct: number } | null> {
  if (!isUuid(estimateId)) return null;
  const { data, error } = await r.admin.from("estimates").select(EST_COLS).eq("id", estimateId).eq("tenant_id", r.tenantId).maybeSingle();
  const est = error || !data ? null : toWsEstimate(data as Record<string, unknown>);
  if (!est) return null;
  const lines = (await loadLinesFor(r.admin, r.tenantId, [est.id])).get(est.id) ?? [];
  return { rows: rowsFromLines(lines, est.meta.boq_qty), overhead_pct: est.meta.overhead_pct };
}

// ── The resource library ─────────────────────────────────────────────────────────────────────────────────────────────────

export type LibraryItem = { id: string; name: string; sku: string | null; ref: string | null; uom: string | null; rate: number | null; group: WsGroup };

/**
 * The resource library is the Products catalogue of this workspace: name, unit and cost (products.cost_price). `available: false`
 * means the workspace has no Products module (or its table is not there yet); the worksheet then takes typed resources only.
 */
export async function searchLibrary(r: EstimatesRequest, q: string): Promise<{ available: boolean; items: LibraryItem[] }> {
  try {
    const { items, available } = await searchCatalogue(r.admin, r.tenantId, q, 30);
    return {
      available,
      items: items.map((p) => ({ id: p.id, name: p.name, sku: p.sku, ref: p.ref, uom: p.uom, rate: p.cost_price != null && Number.isFinite(Number(p.cost_price)) ? Number(p.cost_price) : null, group: groupForItemType(p.item_type) })),
    };
  } catch {
    return { available: false, items: [] };
  }
}
