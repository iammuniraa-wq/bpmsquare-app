import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { TenantFeatures } from "@/lib/constants";
import { readAllPages } from "@/lib/pagedRead";
import { loadEntries, loadMoulds } from "@/lib/productionPlan/server";
import type { RequirementLine } from "./itemRequirements";
import { listRequirements, type Failure } from "./itemRequirementsServer";
import { planChanges, type PlanLine, type PlanResult, type PlannedPiece } from "./requirementPlan";

// The production plan feeds the item requirements of a project: piece -> mould -> its D365 table and bay. Reading only compares; writing is one
// database call that does all or nothing (apply_requirement_plan, 0288). Every query names the tenant.

export type PlanLink = {
  /** The workspace has the production plan and the database is ready for it. */
  on: boolean;
  /** The open lines do not say what the plan says yet. */
  differs: boolean;
  /** Sent lines whose pieces moved in the plan afterwards. */
  moved: string[];
};
const OFF: PlanLink = { on: false, differs: false, moved: [] };
const CODE = /^[A-Za-z0-9][A-Za-z0-9 ._\-/]{0,39}$/;
const code = (v: string | null | undefined) => (v && CODE.test(v.trim()) ? v.trim() : null);

async function compare(admin: SupabaseClient, tenantId: string, projectId: string, lines: readonly RequirementLine[], planReady: boolean): Promise<PlanResult | null> {
  if (!planReady || !lines.length) return null;
  const { data: t } = await admin.from("tenants").select("features").eq("id", tenantId).maybeSingle();
  if (((t as { features?: Partial<TenantFeatures> } | null)?.features ?? {}).production_plan !== true) return null;
  const [plan, plant, items] = await Promise.all([
    loadEntries(admin, tenantId, { projectId }),
    loadMoulds(admin, tenantId),
    readAllPages<{ sku: string; pieces: number | null }>((lo, hi) => admin.from("element_items").select("sku, pieces").eq("tenant_id", tenantId).eq("project_id", projectId).order("id").range(lo, hi)),
  ]);
  if (plan.pending || plant.pending || items.error) return null;
  const mould = new Map(plant.moulds.map((m) => [m.id, m]));
  const pieces: PlannedPiece[] = plan.entries.map((e) => { const m = mould.get(e.mould_id); return { sku: e.sku, plan_date: e.plan_date, table: code(m?.erp_id), bay: code(m?.erp_bay) }; });
  const count = new Map((items.data ?? []).filter((i) => Number(i.pieces) > 0).map((i) => [i.sku, Number(i.pieces)]));
  return planChanges(lines.map((l): PlanLine => ({ ...l, from_plan: l.from_plan === true })), pieces, count);
}

/** Does the plan say something else than the lines? A failed read answers "off": the lines then simply stay as they are. */
export async function planLink(admin: SupabaseClient, tenantId: string, projectId: string, list: { lines: RequirementLine[]; planReady: boolean }): Promise<PlanLink> {
  try {
    const r = await compare(admin, tenantId, projectId, list.lines, list.planReady);
    return r ? { on: true, differs: r.changes.length > 0, moved: r.moved } : OFF;
  } catch {
    return OFF;
  }
}

/** Writes the plan into the open lines. Tries once more when somebody changed a line in between. */
export async function writeFromPlan(admin: SupabaseClient, tenantId: string, projectId: string, userId: string): Promise<{ ok: true; changed: number } | Failure> {
  const failed: Failure = { ok: false, status: 500, error: "The lines could not be brought up to date with the production plan. Try again." };
  for (let attempt = 0; attempt < 2; attempt++) {
    let r: PlanResult | null, list;
    try {
      list = await listRequirements(admin, tenantId, projectId);
      r = await compare(admin, tenantId, projectId, list.lines, list.planReady);
    } catch {
      return failed;
    }
    if (!r?.changes.length) return { ok: true, changed: 0 };
    const { data, error } = await admin.rpc("apply_requirement_plan", {
      p_tenant: tenantId, p_project: projectId, p_user: userId,
      p_seen: Object.fromEntries(list.lines.filter((l) => l.status !== "sent").map((l) => [l.id, l.qty])),
      p_changes: r.changes.map((c) => (c.kind === "delete" ? c : { kind: c.kind, sku: c.sku, ...(c.kind === "update" ? { id: c.id } : {}), ...c.set })),
    });
    if (error) return failed;
    if (data === true) return { ok: true, changed: r.changes.length };
  }
  return failed;
}
