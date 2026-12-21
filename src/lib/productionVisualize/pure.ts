import { GROUP_TYPE, groupExternalId } from "@/lib/productionPlan/erpPlaces";
import { dateOnly, isLate, numberOrNull, statusIn, DEFAULT_FINISHED_STATUSES } from "@/lib/erpInsights/pure";

// Visualize production orders (first draft): everything that needs no database, so it is testable and client-safe.

type Raw = Record<string, unknown>;

export const PRODUCTION_VISUALIZE_PENDING = "A database update is needed first (supabase/migrations/0275_production_visualize.sql).";

// ── Stages ──────────────────────────────────────────────────────────────────

export const STAGES = ["Created", "Estimated", "Scheduled", "Released", "Started", "Reported finished", "Ended"] as const;
export type StageIndex = 0 | 1 | 2 | 3 | 4 | 5 | 6;

const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const STAGE_OF: Record<string, StageIndex> = {
  created: 0, estimated: 1, scheduled: 2, released: 3, startedup: 4, started: 4,
  reportedfinished: 5, reportedasfinished: 5, completed: 6, ended: 6,
};

/** The stage of an F&O status; null for a status we do not know (it is then drawn as "other"). */
export function stageOf(status: string | null | undefined): StageIndex | null {
  if (!status) return null;
  return STAGE_OF[norm(status)] ?? null;
}

export type VOrder = {
  id: string; order_ref: string; project_ref: string | null; project_id: string | null; item_ref: string | null; item_name: string | null;
  status: string | null; qty: number | null; qty_remaining: number | null; due_date: string | null; started_at: string | null;
};

export const isFinishedOrder = (o: Pick<VOrder, "status">, finished: readonly string[] = DEFAULT_FINISHED_STATUSES): boolean => statusIn(o.status, finished);
export const isLateOrder = (o: Pick<VOrder, "status" | "due_date">, today: string, finished: readonly string[] = DEFAULT_FINISHED_STATUSES): boolean => isLate(o, finished, today);

export function stageCounts(orders: readonly Pick<VOrder, "status">[]): { counts: number[]; other: number } {
  const counts = STAGES.map(() => 0);
  let other = 0;
  for (const o of orders) {
    const s = stageOf(o.status);
    if (s === null) other++; else counts[s]++;
  }
  return { counts, other };
}

// ── Filter and group ────────────────────────────────────────────────────────

export type OrderFilter = { project?: string | null; stage?: StageIndex | null; late?: boolean; q?: string };

export function filterOrders<T extends VOrder>(orders: readonly T[], f: OrderFilter, today: string, finished: readonly string[] = DEFAULT_FINISHED_STATUSES): T[] {
  const q = f.q?.trim().toLowerCase();
  return orders.filter((o) => {
    if (f.project && o.project_id !== f.project) return false;
    if (f.stage !== null && f.stage !== undefined && stageOf(o.status) !== f.stage) return false;
    if (f.late && !isLate(o, finished, today)) return false;
    if (q && !`${o.order_ref} ${o.item_ref ?? ""} ${o.item_name ?? ""}`.toLowerCase().includes(q)) return false;
    return true;
  });
}

export type ProjectGroup = { id: string | null; label: string; open: number; late: number; finished: number };

export function groupByProject(orders: readonly VOrder[], labels: ReadonlyMap<string, string>, today: string, finished: readonly string[] = DEFAULT_FINISHED_STATUSES): ProjectGroup[] {
  const by = new Map<string, ProjectGroup>();
  for (const o of orders) {
    const key = o.project_id ?? "";
    let g = by.get(key);
    if (!g) { g = { id: o.project_id, label: o.project_id ? labels.get(o.project_id) ?? o.project_ref ?? "Project" : "No project", open: 0, late: 0, finished: 0 }; by.set(key, g); }
    if (statusIn(o.status, finished)) g.finished++;
    else { g.open++; if (isLate(o, finished, today)) g.late++; }
  }
  return [...by.values()].sort((a, b) => b.late - a.late || b.open - a.open || a.label.localeCompare(b.label));
}

// ── Drawing link ────────────────────────────────────────────────────────────

/**
 * An item number ends with the drawing number: "P26/29-V1AM-MO-IPL-2012" is drawing "V1AM-MO-IPL-2012". Every dash-separated suffix is tried,
 * the longest first, against the register's own numbers; null when none matches (the link is then not shown).
 */
export function matchDrawing<T extends { drawing_no: string }>(itemRef: string | null | undefined, drawings: readonly T[]): T | null {
  if (!itemRef) return null;
  const byNo = new Map(drawings.map((d) => [d.drawing_no.trim().toLowerCase(), d]));
  const parts = itemRef.trim().split("-");
  for (let i = 1; i < parts.length; i++) {
    const hit = byNo.get(parts.slice(i).join("-").toLowerCase());
    if (hit) return hit;
  }
  return null;
}

// ── Beds on an auto grid ────────────────────────────────────────────────────

export type Bed = { id: string; label: string };
export type BedSlot = Bed & { col: number; row: number; x: number; z: number };

/**
 * Beds: the resources of type Machine that a route job names (people and tools are not beds). A resource list with no type kept (or none read)
 * falls back to every listed resource, and with no list at all to the resources the route jobs name. Sorted, so the grid does not jump between reads.
 */
export function bedsFrom(all: readonly VResource[], ops: readonly Pick<VOperation, "resource_ref">[]): Bed[] {
  const resources = all.filter((r) => r.type !== GROUP_TYPE);
  const used = new Set(ops.map((o) => o.resource_ref).filter((x): x is string => !!x));
  const typed = resources.some((r) => r.type);
  const seen = new Map<string, string>();
  for (const r of resources) {
    if (!r.resource_ref || seen.has(r.resource_ref)) continue;
    if (typed && !/machine/i.test(r.type ?? "")) continue;
    if (used.size && !used.has(r.resource_ref)) continue;
    seen.set(r.resource_ref, r.name?.trim() || r.resource_ref);
  }
  if (!seen.size) for (const ref of used) seen.set(ref, ref);
  return [...seen].map(([id, label]) => ({ id, label })).sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
}

/** A square-ish grid, centred on the origin. `pitch` is the distance between bed centres. */
export function autoGrid(beds: readonly Bed[], pitch = 6): BedSlot[] {
  const cols = Math.max(1, Math.ceil(Math.sqrt(beds.length)));
  const rows = Math.max(1, Math.ceil(beds.length / cols));
  return beds.map((b, i) => {
    const col = i % cols, row = Math.floor(i / cols);
    return { ...b, col, row, x: (col - (cols - 1) / 2) * pitch, z: (row - (rows - 1) / 2) * pitch };
  });
}

/** The bed an order sits on: the bed resource of its first route operation that is not finished, else its first operation on a bed. */
export function bedOfOrder(orderRef: string, ops: readonly VOperation[], bedIds?: ReadonlySet<string>): string | null {
  const mine = ops.filter((o) => o.order_ref === orderRef && o.resource_ref && (!bedIds || bedIds.has(o.resource_ref)));
  if (!mine.length) return null;
  const sorted = [...mine].sort((a, b) => (numberOrNull(a.operation_no) ?? 0) - (numberOrNull(b.operation_no) ?? 0));
  return (sorted.find((o) => !opDone(o.status)) ?? sorted[0]).resource_ref;
}

/** "10 – PC Form": the next open operation of an order, for the stat tile and the Overview. */
export function operationLabel(orderRef: string, ops: readonly VOperation[]): string | null {
  const mine = ops.filter((o) => o.order_ref === orderRef);
  if (!mine.length) return null;
  const sorted = [...mine].sort((a, b) => (numberOrNull(a.operation_no) ?? 0) - (numberOrNull(b.operation_no) ?? 0));
  const op = sorted.find((o) => !opDone(o.status)) ?? sorted[0];
  const what = op.resource_ref ?? op.operation_name ?? op.operation_id;
  return [op.operation_no, what].filter(Boolean).join(" – ") || null;
}

export function plannedHours(orderRef: string, ops: readonly Pick<VOperation, "order_ref" | "hours">[]): number | null {
  let sum = 0, any = false;
  for (const o of ops) if (o.order_ref === orderRef && o.hours !== null) { sum += o.hours; any = true; }
  return any ? Math.round(sum * 100) / 100 : null;
}

/** Beds as long slabs in rows, centred on the origin: one column up to 3 beds, two up to 10, else three. */
export function layoutBeds(beds: readonly Bed[]): { slots: BedSlot[]; width: number; depth: number } {
  const cols = beds.length <= 3 ? 1 : beds.length <= 10 ? 2 : 3;
  const rows = Math.max(1, Math.ceil(beds.length / cols));
  const pitchX = 15, pitchZ = 4.6;
  const slots = beds.map((b, i) => {
    const col = i % cols, row = Math.floor(i / cols);
    return { ...b, col, row, x: (col - (cols - 1) / 2) * pitchX, z: (row - (rows - 1) / 2) * pitchZ };
  });
  return { slots, width: cols * pitchX + 6, depth: rows * pitchZ + 8 };
}

export const opDone = (status: string | null | undefined): boolean => !!status && /ended|finished|completed/i.test(status);

// ── New reads: mapping a row (field names come from the catalog map, never hard-coded) ──

export type VOperation = { external_id: string; order_ref: string; operation_no: string | null; operation_id: string | null; operation_name: string | null; resource_ref: string | null; resource_group: string | null; hours: number | null; status: string | null };
export type VBomLine = { external_id: string; order_ref: string; line_no: string | null; item_ref: string | null; item_name: string | null; qty: number | null; unit: string | null; qty_remaining: number | null };
export type VResource = { external_id: string; resource_ref: string; name: string | null; type: string | null; resource_group: string | null };

const text = (v: unknown, max = 200): string | null => {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s ? s.slice(0, max) : null;
};
const pick = (row: Raw, map: Record<string, string>, col: string): unknown => (map[col] ? row[map[col]] : undefined);

export function mapOperation(row: Raw, map: Record<string, string>): VOperation | null {
  const order_ref = text(pick(row, map, "order_ref"));
  if (!order_ref) return null;
  const operation_no = text(pick(row, map, "operation_no"), 20), operation_id = text(pick(row, map, "operation_id"), 60);
  return {
    external_id: `${order_ref}|${operation_no ?? operation_id ?? "0"}`, order_ref, operation_no, operation_id, operation_name: text(pick(row, map, "operation_name")),
    resource_ref: text(pick(row, map, "resource_ref"), 60), resource_group: text(pick(row, map, "resource_group"), 60), hours: numberOrNull(pick(row, map, "hours")), status: text(pick(row, map, "status"), 60),
  };
}

export function mapBomLine(row: Raw, map: Record<string, string>): VBomLine | null {
  const order_ref = text(pick(row, map, "order_ref"));
  if (!order_ref) return null;
  const line_no = text(pick(row, map, "line_no"), 20), item_ref = text(pick(row, map, "item_ref"), 100);
  if (!line_no && !item_ref) return null;
  return {
    external_id: `${order_ref}|${line_no ?? item_ref}`, order_ref, line_no, item_ref, item_name: text(pick(row, map, "item_name")),
    qty: numberOrNull(pick(row, map, "qty")), unit: text(pick(row, map, "unit"), 20), qty_remaining: numberOrNull(pick(row, map, "qty_remaining")),
  };
}

export function mapResource(row: Raw, map: Record<string, string>): VResource | null {
  const resource_ref = text(pick(row, map, "resource_ref"), 60);
  if (!resource_ref) return null;
  return { external_id: resource_ref, resource_ref, name: text(pick(row, map, "name")), type: text(pick(row, map, "type"), 60), resource_group: text(pick(row, map, "resource_group"), 60) };
}

/** A resource group (the bay of an item requirement), kept beside the resources and told apart by its type. */
export function mapResourceGroup(row: Raw, map: { id: string; name: string }): VResource | null {
  const id = text(row[map.id], 60);
  return id ? { external_id: groupExternalId(id), resource_ref: id, name: text(row[map.name]), type: GROUP_TYPE, resource_group: null } : null;
}

/** OData filter for a set of order numbers (a long list is read in chunks by the caller). */
export function orderNumbersFilter(field: string, refs: readonly string[]): string {
  return refs.map((r) => `${field} eq '${r.replace(/'/g, "''")}'`).join(" or ");
}

export { dateOnly };
