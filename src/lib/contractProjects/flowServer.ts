import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { summaryOf } from "@/lib/cad/proposal";
import { pickRevision } from "@/components/drawings/view";
import { foStatusOf, type FlowFoStatus } from "@/lib/drawings/flowStatus";
import { loadFoStates } from "@/lib/drawings/foStateServer";
import { loadProposalsOf } from "@/lib/drawings/proposalStore";
import { stripEstimateTag } from "@/lib/estimator/lineEstimate";
import { loadApprovals } from "@/lib/recordApprovals/server";
import type { ApprovalView } from "@/lib/recordApprovals/rules";
import { isMissingSchema } from "@/lib/tender/server";
import type { DrawingSize } from "./flow";
import type { ProjectRow } from "./types";

// Reads and the small writes of the drawings flow (src/lib/contractProjects/flow.ts). Service-role client: every query names the tenant, and a
// BOQ line is accepted only when it belongs to the quote the project was made from.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const FLOW_UPDATE_NEEDED = "This needs a database update (migration 0280). Ask your administrator to apply it.";

export type FlowQuote = { type: "standard_quote" | "quotation"; id: string };
export type FlowLine = { id: string; no: string; text: string; uom: string | null; qty: number };

/** The lines of the awarded quote as a bill of quantities: what was sold, without a price. */
export async function loadFlowLines(admin: SupabaseClient, tenantId: string, quote: FlowQuote | null): Promise<FlowLine[]> {
  if (!quote) return [];
  const { data } = quote.type === "standard_quote"
    ? await admin.from("standard_quote_lines").select("*").eq("tenant_id", tenantId).eq("standard_quote_id", quote.id).order("sl_no").limit(500)
    : await admin.from("quote_lines").select("*").eq("tenant_id", tenantId).eq("quote_id", quote.id).order("sl_no").limit(500);
  return ((data ?? []) as Record<string, unknown>[]).map((l, i) => ({
    id: String(l.id), no: l.sl_no == null ? String(i + 1) : String(l.sl_no), text: stripEstimateTag(String(l.description ?? "")).trim() || `Line ${i + 1}`,
    uom: typeof l.uom === "string" && l.uom.trim() ? l.uom.trim() : null, qty: Number(l.qty) || 0,
  }));
}

/** The quote a project was made from, straight from its own row. */
export const quoteOfProject = (p: Pick<ProjectRow, "source_type" | "source_id">): FlowQuote | null =>
  p.source_id && (p.source_type === "standard_quote" || p.source_type === "quotation") ? { type: p.source_type, id: p.source_id } : null;

export async function loadLinesOfProject(admin: SupabaseClient, tenantId: string, projectId: string): Promise<FlowLine[]> {
  if (!UUID.test(projectId)) return [];
  const { data } = await admin.from("contract_projects").select("source_type, source_id").eq("id", projectId).eq("tenant_id", tenantId).maybeSingle();
  return data ? loadFlowLines(admin, tenantId, quoteOfProject(data as unknown as ProjectRow)) : [];
}

export type FlowDrawing = {
  id: string; no: string; title: string; rev: string | null; revisionId: string | null; hasFile: boolean;
  fromDeal: boolean; lineId: string | null; size: DrawingSize; fo: FlowFoStatus; approval: ApprovalView | null;
};

/** The drawings of a project or of a deal, each as its newest revision is now: size read from the sheet, approval, and what D365 says. */
export async function loadFlowDrawings(admin: SupabaseClient, tenantId: string, of: { projectId: string } | { opportunityId: string }, userId: string): Promise<FlowDrawing[]> {
  const base = admin.from("drawings").select("id, drawing_no, title, opportunity_id, project_id").eq("tenant_id", tenantId).is("archived_at", null);
  const { data, error } = await ("projectId" in of ? base.eq("project_id", of.projectId) : base.eq("opportunity_id", of.opportunityId)).order("drawing_no").limit(500);
  if (error || !data?.length) return [];
  const rows = data as { id: string; drawing_no: string; title: string; opportunity_id: string | null; project_id: string | null }[];
  const ids = rows.map((d) => d.id);
  const [{ data: revs }, proposals, fo, lines] = await Promise.all([
    admin.from("drawing_revisions").select("id, drawing_id, rev_no, rev_label, status, file_path").eq("tenant_id", tenantId).in("drawing_id", ids).limit(5000),
    loadProposalsOf(admin, tenantId, ids),
    loadFoStates(admin, tenantId, { drawingIds: ids }),
    lineIdsOf(admin, tenantId, ids),
  ]);
  type Rev = { id: string; drawing_id: string; rev_no: number; rev_label: string; status: string; file_path: string | null };
  const byDrawing = new Map<string, Rev[]>();
  for (const r of (revs ?? []) as Rev[]) byDrawing.set(r.drawing_id, [...(byDrawing.get(r.drawing_id) ?? []), r]);
  const now = new Map(rows.map((d) => [d.id, pickRevision(byDrawing.get(d.id) ?? []) ?? null]));
  const { views } = await loadApprovals(admin, tenantId, "drawings", new Map(rows.map((d) => [d.id, now.get(d.id)?.id ?? null])), userId);
  return rows.map((d) => {
    const r = now.get(d.id) ?? null;
    const p = r ? proposals.find((x) => x.revision_id === r.id) : undefined;
    const sum = p ? summaryOf(p.proposal) : null;
    return {
      id: d.id, no: d.drawing_no, title: d.title, rev: r?.rev_label ?? null, revisionId: r?.id ?? null, hasFile: !!r?.file_path,
      fromDeal: !!d.opportunity_id, lineId: lines.get(d.id) ?? null,
      size: { pieces: sum?.required_qty ?? null, area_m2: sum?.area_m2 ?? null, volume_m3: sum?.volume_m3 ?? null, weight_t: sum?.weight_t ?? null },
      fo: foStatusOf(r ? fo.rows.find((x) => x.revision_id === r.id) ?? null : null), approval: views.get(d.id) ?? null,
    };
  });
}

/** Which BOQ line each drawing is for. Read on its own so a database without 0280 still shows the drawings. */
export async function lineIdsOf(admin: SupabaseClient, tenantId: string, drawingIds: readonly string[]): Promise<Map<string, string>> {
  if (drawingIds.length === 0) return new Map();
  const { data, error } = await admin.from("drawings").select("id, boq_line_id").eq("tenant_id", tenantId).in("id", [...drawingIds]).not("boq_line_id", "is", null);
  return error ? new Map() : new Map(((data ?? []) as { id: string; boq_line_id: string }[]).map((d) => [d.id, d.boq_line_id]));
}

/** Sets (or clears) the BOQ line of a drawing after checking that it is a line of that project's own quote. */
export async function setBoqLine(admin: SupabaseClient, tenantId: string, drawingId: string, projectId: string | null, lineId: string | null): Promise<{ ok: true; text: string | null } | { ok: false; status: number; error: string }> {
  let text: string | null = null;
  if (lineId) {
    const line = projectId ? (await loadLinesOfProject(admin, tenantId, projectId)).find((l) => l.id === lineId) : undefined;
    if (!line) return { ok: false, status: 422, error: "That BOQ line is not on this project's quote" };
    text = `${line.no}. ${line.text}`.slice(0, 120);
  }
  const { error } = await admin.from("drawings").update({ boq_line_id: lineId }).eq("id", drawingId).eq("tenant_id", tenantId);
  if (error) return isMissingSchema(error) ? { ok: false, status: 503, error: FLOW_UPDATE_NEEDED } : { ok: false, status: 500, error: "The BOQ line could not be saved" };
  return { ok: true, text };
}

/** The drawings made while estimating move into the project of the won deal, with the items already made from them. Returns their numbers. */
export async function moveDealDrawings(admin: SupabaseClient, tenantId: string, opportunityId: string | null, projectId: string): Promise<{ id: string; drawing_no: string; title: string }[]> {
  if (!opportunityId) return [];
  const { data, error } = await admin.from("drawings").update({ project_id: projectId, updated_at: new Date().toISOString() })
    .eq("tenant_id", tenantId).eq("opportunity_id", opportunityId).is("project_id", null).is("archived_at", null).select("id, drawing_no, title");
  if (error) { console.error("[project flow] the deal's drawings were not moved", error.message); return []; }
  const moved = (data ?? []) as { id: string; drawing_no: string; title: string }[];
  if (moved.length) await admin.from("element_items").update({ project_id: projectId }).eq("tenant_id", tenantId).in("drawing_id", moved.map((d) => d.id)).is("project_id", null);
  return moved;
}

/** How many drawings of a deal would come along when its project is made. */
export async function countDealDrawings(admin: SupabaseClient, tenantId: string, opportunityId: string | null): Promise<number> {
  if (!opportunityId) return 0;
  const { count } = await admin.from("drawings").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId).eq("opportunity_id", opportunityId).is("project_id", null).is("archived_at", null);
  return count ?? 0;
}

/**
 * Which of these projects production has work for in D365: an item requirement was sent, or a production order came back. A database without one of
 * the tables yet reads as none.
 */
export async function projectsWithRequirementSent(admin: SupabaseClient, tenantId: string, projectIds: string[]): Promise<Set<string>> {
  if (projectIds.length === 0) return new Set();
  const [sent, orders] = await Promise.all([
    admin.from("project_item_requirements").select("project_id").eq("tenant_id", tenantId).in("project_id", projectIds).eq("status", "sent").limit(1000),
    // One head count per project: a large project alone could fill a plain answer and hide the others.
    Promise.all(projectIds.slice(0, 100).map(async (id) => ((await admin.from("erp_production_orders").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId).eq("project_id", id)).count ?? 0) > 0 ? id : null)),
  ]);
  return new Set([...((sent.data ?? []) as { project_id: string }[]).map((r) => r.project_id), ...orders.filter((x): x is string => !!x)]);
}

export async function requirementSent(admin: SupabaseClient, tenantId: string, projectId: string): Promise<{ lines: number; sent: boolean }> {
  const [{ count }, sent] = await Promise.all([
    admin.from("project_item_requirements").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId).eq("project_id", projectId),
    projectsWithRequirementSent(admin, tenantId, [projectId]),
  ]);
  return { lines: count ?? 0, sent: sent.has(projectId) };
}
