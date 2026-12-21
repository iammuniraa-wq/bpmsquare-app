import { isIsoDay } from "./rules";
import type { ErpState, PlanEntry, PlanStatus } from "./types";

// Release to D365: one production order per planned piece, dated on its day and made on its mould. This file only decides WHAT is sent and
// what each answer does to the rows; the call itself is in erpOrders.ts, behind OrderWriter.

export type OrderDraft = {
  entryId: string; sku: string; projectId: string; projectErpId: string | null; mouldId: string; mouldErpId: string | null; date: string; qty: 1;
};

export type ReleaseSource = Pick<PlanEntry, "id" | "project_id" | "mould_id" | "plan_date" | "status" | "erp_state" | "sku">;

/**
 * The pieces a release takes: everything planned, and the released ones that D365 has not accepted yet (waiting or failed), so a second press
 * is also the retry. A piece whose drawing is locked is left out and named. The week-approval step plugs in at `weekGate`: it returns a reason to
 * hold the whole release, or null; there is none today.
 */
export function releasable(entries: readonly ReleaseSource[], lockedItemSkus: ReadonlySet<string>, weekGate: (entries: readonly ReleaseSource[]) => string | null = () => null): { take: ReleaseSource[]; left: { id: string; sku: string; why: string }[]; held: string | null } {
  const held = weekGate(entries);
  if (held) return { take: [], left: [], held };
  const take: ReleaseSource[] = [], left: { id: string; sku: string; why: string }[] = [];
  for (const e of entries) {
    const open = e.status === "planned" || (e.status === "released" && e.erp_state !== "created");
    if (!open) continue;
    if (lockedItemSkus.has(e.sku)) { left.push({ id: e.id, sku: e.sku, why: "Drawing not approved" }); continue; }
    if (!isIsoDay(e.plan_date)) { left.push({ id: e.id, sku: e.sku, why: "No valid day" }); continue; }
    take.push(e);
  }
  take.sort((a, b) => a.plan_date.localeCompare(b.plan_date) || a.mould_id.localeCompare(b.mould_id) || a.sku.localeCompare(b.sku));
  return { take, left, held: null };
}

/** One draft per piece. */
export function buildDrafts(take: readonly ReleaseSource[], projectErp: ReadonlyMap<string, string | null>, mouldErp: ReadonlyMap<string, string | null>): OrderDraft[] {
  return take.map((e) => ({
    entryId: e.id, sku: e.sku, projectId: e.project_id, projectErpId: projectErp.get(e.project_id) ?? null,
    mouldId: e.mould_id, mouldErpId: mouldErp.get(e.mould_id) ?? null, date: e.plan_date, qty: 1,
  }));
}

export type OrderResult = { entryId: string; ok: true; ref: string } | { entryId: string; ok: false; error: string };

export type RowUpdate = { id: string; status: PlanStatus; erp_state: ErpState; erp_order_ref: string | null; erp_error: string | null };

/** What an answer does to a row. No answer for a piece = queued: it is released and waits for D365, it is never shown as made. */
export function applyResults(drafts: readonly OrderDraft[], results: readonly OrderResult[]): RowUpdate[] {
  const by = new Map(results.map((r) => [r.entryId, r]));
  return drafts.map((d) => {
    const r = by.get(d.entryId);
    if (!r) return { id: d.entryId, status: "released", erp_state: "waiting", erp_order_ref: null, erp_error: null };
    if (r.ok) return { id: d.entryId, status: "released", erp_state: "created", erp_order_ref: r.ref.slice(0, 60), erp_error: null };
    return { id: d.entryId, status: "released", erp_state: "failed", erp_order_ref: null, erp_error: r.error.slice(0, 400) };
  });
}

/** A released piece goes back to planned only while D365 has made no order for it: an order that exists is changed in D365, not forgotten here. */
export function takeBackProblem(e: Pick<ReleaseSource, "status" | "erp_state">): string | null {
  if (e.status !== "released") return e.status === "planned" ? "It is not released" : "It is cast and stays on the record";
  return e.erp_state === "created" ? "D365 has made its order already" : null;
}

export type ReleaseTally = { created: number; waiting: number; failed: number };
export const tally = (u: readonly RowUpdate[]): ReleaseTally => ({
  created: u.filter((x) => x.erp_state === "created").length, waiting: u.filter((x) => x.erp_state === "waiting").length, failed: u.filter((x) => x.erp_state === "failed").length,
});
