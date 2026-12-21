import "server-only";
import { logChangeBatch } from "@/lib/changeLog";
import { chunk } from "@/lib/erpInsights/pure";
import { addDays, firstWeekday, isIsoDay, weekStartOf } from "./rules";
import { applyResults, buildDrafts, releasable, tally, type ReleaseTally } from "./release";
import { orderWriterFor } from "./erpOrders";
import { loadEntries, loadPlanConfig, loadPlanItems, needsUpdate, todayIso, type Failure, type PlanCtx } from "./server";
import type { PlanEntry } from "./types";

// Release the planned pieces of a working week (the workspace's own, from its settings) or of one project in it to D365. Tenant-scoped on every query; the caller has passed the write gate.

export type ReleaseOutcome = ReleaseTally & { wired: boolean; left: { id: string; sku: string; why: string }[]; held: string | null; total: number };

export async function releaseWeek(ctx: PlanCtx, body: { week?: unknown; project_id?: unknown; only_planned?: unknown }, actorEmail: string | null): Promise<{ ok: true; outcome: ReleaseOutcome } | ({ ok: false } & Failure)> {
  const { admin, tenantId, supabase } = ctx;
  const day = isIsoDay(body.week) ? body.week : todayIso();
  const { settings } = await loadPlanConfig(admin, tenantId);
  const from = weekStartOf(day, firstWeekday(settings.workingDays)), to = addDays(from, 6);
  const projectId = typeof body.project_id === "string" && body.project_id ? body.project_id : undefined;

  const ent = await loadEntries(admin, tenantId, { from, to, projectId });
  if (ent.pending) return { ok: false, ...needsUpdate() };
  const open = ent.entries.filter((e) => e.status === "planned" || (body.only_planned !== true && e.status === "released" && e.erp_state !== "created"));
  if (open.length === 0) return { ok: true, outcome: { created: 0, waiting: 0, failed: 0, wired: false, left: [], held: null, total: 0 } };

  const items = await loadPlanItems(admin, tenantId, ctx.userId, { itemIds: [...new Set(open.map((e) => e.element_item_id))] });
  const lockedSkus = new Set(items.filter((i) => i.lock).map((i) => i.sku));
  const { take, left, held } = releasable(open, lockedSkus);
  if (held || take.length === 0) return { ok: true, outcome: { created: 0, waiting: 0, failed: 0, wired: false, left, held, total: 0 } };

  const projectErp = new Map<string, string | null>(), mouldErp = new Map<string, string | null>();
  for (const part of chunk([...new Set(take.map((e) => e.project_id))], 100)) {
    const { data } = await admin.from("contract_projects").select("id, erp_id").eq("tenant_id", tenantId).in("id", part);
    for (const p of (data ?? []) as { id: string; erp_id: string | null }[]) projectErp.set(p.id, p.erp_id);
  }
  for (const part of chunk([...new Set(take.map((e) => e.mould_id))], 100)) {
    const { data } = await admin.from("production_moulds").select("id, erp_id").eq("tenant_id", tenantId).in("id", part);
    for (const m of (data ?? []) as { id: string; erp_id: string | null }[]) mouldErp.set(m.id, m.erp_id);
  }

  const drafts = buildDrafts(take, projectErp, mouldErp);
  const writer = await orderWriterFor(admin, tenantId);
  const results = await writer.create(drafts);
  const updates = applyResults(drafts, results);
  const now = new Date().toISOString();
  const before = new Map(take.map((e) => [e.id, e]));

  const groups = new Map<string, { ids: string[]; set: Record<string, unknown> }>();
  for (const u of updates) {
    const fresh = before.get(u.id)?.status === "planned";
    const set = { status: u.status, erp_state: u.erp_state, erp_order_ref: u.erp_order_ref, erp_error: u.erp_error, updated_at: now, ...(fresh ? { released_at: now, released_by: ctx.userId } : {}) };
    const key = JSON.stringify(set);
    const g = groups.get(key) ?? { ids: [] as string[], set: set as Record<string, unknown> };
    g.ids.push(u.id);
    groups.set(key, g);
  }
  for (const g of groups.values()) {
    for (const part of chunk(g.ids, 200)) {
      const { error } = await admin.from("production_plan_entries").update(g.set).in("id", part).eq("tenant_id", tenantId);
      if (error) return { ok: false, status: 500, error: "The release could not be saved. Nothing further was sent." };
    }
  }
  await logChangeBatch(supabase, updates.filter((u) => before.get(u.id)?.status === "planned").map((u) => {
    const e = before.get(u.id) as PlanEntry;
    return {
      tenantId, objectType: "production_plan", objectId: u.id, objectLabel: `${e.sku} · ${e.plan_date}`, action: "update" as const, actorId: ctx.userId, actorEmail,
      changes: [{ field: "Status", from: "Planned", to: u.erp_state === "created" ? "Released to D365" : u.erp_state === "failed" ? "Released, D365 refused it" : "Released, waiting for D365" }],
    };
  }));
  return { ok: true, outcome: { ...tally(updates), wired: writer.wired, left, held: null, total: updates.length } };
}
