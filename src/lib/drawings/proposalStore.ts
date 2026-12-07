import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ProductProposal } from "@/lib/cad/proposal";
import { summaryOf } from "@/lib/cad/proposal";
import { isMissingSchema, type DrawingCtx, type Failure } from "./server";
import type { RevisionRow } from "./types";

// Where a proposed product lives: ONE row of the revision's elements (model id "cad:<number>"), carrying the proposal, its checks and its
// evidence in the three columns migration 0269 adds. Only this file and the register's own routes name the elements table here. Writes use the
// service-role client and name the tenant; a revision that left draft is frozen by the trigger of 0256, so only a draft takes a proposal.

export const PROPOSAL_MIGRATION = "supabase/migrations/0269_drawing_element_proposals.sql";
export const needsProposalUpdate = (): Failure => ({
  status: 503, error: "The Review view is not available yet. A database update is needed (migration 0269). Ask your administrator to apply it.",
  extra: { needsDatabaseUpdate: true, bundle: PROPOSAL_MIGRATION },
});

export const proposalUid = (base: string): string => `cad:${base.toUpperCase()}`;

const COLS = "id, revision_id, drawing_id, model_uid, proposal";

export type StoredProposal = { id: string; revision_id: string; drawing_id: string; proposal: ProductProposal };
export type LoadedProposal = { kind: "pending" } | { kind: "none" } | { kind: "ok"; stored: StoredProposal };

const valid = (p: unknown): p is ProductProposal => !!p && typeof p === "object" && (p as ProductProposal).version === 1 && Array.isArray((p as ProductProposal).lines);

export async function loadProposal(admin: SupabaseClient, tenantId: string, revisionId: string): Promise<LoadedProposal> {
  const { data, error } = await admin.from("drawing_revision_elements").select(COLS).eq("tenant_id", tenantId).eq("revision_id", revisionId).like("model_uid", "cad:%").limit(1);
  if (error) return isMissingSchema(error) ? { kind: "pending" } : { kind: "none" };
  const r = ((data ?? []) as unknown as { id: string; revision_id: string; drawing_id: string; proposal: unknown }[])[0];
  if (!r || !valid(r.proposal)) return { kind: "none" };
  return { kind: "ok", stored: { id: r.id, revision_id: r.revision_id, drawing_id: r.drawing_id, proposal: r.proposal } };
}

/** The proposals of several drawings (the products of one project or tender), newest revision of each. */
export async function loadProposalsOf(admin: SupabaseClient, tenantId: string, drawingIds: readonly string[]): Promise<StoredProposal[]> {
  if (drawingIds.length === 0) return [];
  const { data, error } = await admin.from("drawing_revision_elements").select(COLS).eq("tenant_id", tenantId).in("drawing_id", [...drawingIds]).like("model_uid", "cad:%").limit(500);
  if (error) return [];
  return ((data ?? []) as unknown as { id: string; revision_id: string; drawing_id: string; proposal: unknown }[]).filter((r) => valid(r.proposal)).map((r) => ({ id: r.id, revision_id: r.revision_id, drawing_id: r.drawing_id, proposal: r.proposal as ProductProposal }));
}

const num = (v: number | null | undefined): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Stores the proposal as the revision's one proposal row (replacing an earlier one). A draft revision only. */
export async function saveProposal(ctx: DrawingCtx, rev: RevisionRow, p: ProductProposal, existingId: string | null): Promise<{ ok: true; id: string } | ({ ok: false } & Failure)> {
  if (rev.status !== "draft") return { ok: false, status: 409, error: "Only a draft revision can take a proposal" };
  const sum = summaryOf(p);
  const values = {
    model_uid: proposalUid(p.base), element_code: p.base, element_type: p.type, qty: num(sum.required_qty) ?? 1, unit: "pcs",
    volume_m3: num(sum.volume_m3), area_m2: num(sum.area_m2), weight_t: num(sum.weight_t), weight_calculated: false,
    attrs: { source: "sheet", reader: p.reader },
    proposal: p, checks: p.checks, evidence: { spec: Object.fromEntries(Object.entries(p.spec).map(([k, v]) => [k, v.evidence])), title: Object.fromEntries(Object.entries(p.title).map(([k, v]) => [k, v.evidence])) },
  };
  if (existingId) {
    const { data, error } = await ctx.admin.from("drawing_revision_elements").update(values).eq("id", existingId).eq("tenant_id", ctx.tenantId).eq("revision_id", rev.id).select("id").maybeSingle();
    if (error) return isMissingSchema(error) ? { ok: false, ...needsProposalUpdate() } : { ok: false, status: 500, error: "The proposal could not be stored" };
    if (data) return { ok: true, id: (data as { id: string }).id };
  }
  const { data: rows } = await ctx.admin.from("drawing_revision_elements").select("row_no").eq("tenant_id", ctx.tenantId).eq("revision_id", rev.id).order("row_no", { ascending: false }).limit(1);
  const next = Number(((rows ?? []) as { row_no?: number }[])[0]?.row_no ?? 0) + 1;
  const ins = await ctx.admin.from("drawing_revision_elements").insert({ tenant_id: ctx.tenantId, revision_id: rev.id, drawing_id: rev.drawing_id, row_no: next, ...values }).select("id").single();
  if (ins.error || !ins.data) {
    if (isMissingSchema(ins.error)) return { ok: false, ...needsProposalUpdate() };
    if (ins.error?.code === "23505") return { ok: false, status: 409, error: "This product is being read right now. Try again in a moment" };
    return { ok: false, status: 500, error: "The proposal could not be stored" };
  }
  return { ok: true, id: (ins.data as { id: string }).id };
}
