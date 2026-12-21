import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { readTable } from "@/lib/erpInsights/rows";
import { chunk } from "@/lib/erpInsights/pure";
import { tableOf, type OrderPlace } from "@/lib/productionPlan/orderPlaces";
import { planPlacesOfOrders } from "@/lib/productionPlan/orderPlacesServer";
import {
  STAGES, bedOfOrder, bedsFrom, groupByProject, isLateOrder, layoutBeds, matchDrawing, operationLabel, plannedHours, stageOf,
  type BedSlot, type ProjectGroup, type StageIndex, type VBomLine, type VOperation, type VOrder, type VResource,
} from "./pure";

// Reads for Visualize production orders. Server only, service role: every query names the tenant (the caller has already passed
// requireTenantUser, the feature and the workcenter check). A table that migration 0275 has not created yet reads as "not read yet", never an error.
// LEAN BY DESIGN: the order table holds tens of thousands of rows, so nothing here reads it whole. Counts are head counts, the floor and the
// list read only the open orders they draw, and one order's detail is a separate call (loadOrderDetail) made when somebody opens it.

const PAGE_SIZE = 25;
const OPEN_CAP = 400;
const PER_BED = 8;
const UNASSIGNED_CAP = 12;
export const UNASSIGNED_BED = "__unassigned";
const ORDER_COLS = "id, order_ref, project_ref, project_id, item_ref, item_name, status, qty, qty_remaining, due_date, started_at";

// Status matchers per stage, as case-insensitive PostgREST patterns (`*` is the wildcard inside or()).
const STAGE_LIKE: readonly (readonly string[])[] = [["created"], ["estimated"], ["scheduled"], ["released"], ["started*"], ["reported*finished"], ["ended", "completed"]];
const likeOr = (patterns: readonly string[]) => patterns.map((p) => `status.ilike.${p}`).join(",");
const OPEN_OR = likeOr(STAGE_LIKE.slice(0, 5).flat());
const FINISHED_OR = likeOr(STAGE_LIKE.slice(5).flat());

export type FloorOrder = VOrder & {
  stage: StageIndex; late: boolean; bed: string | null; hours: number | null; op: string | null;
};

export type ListParams = { project: string | null; stage: StageIndex | null; late: boolean; q: string; page: number; order: string | null };

export type OrderDetail = {
  order: VOrder; late: boolean; projectLabel: string | null; drawing: { id: string; drawing_no: string } | null;
  ops: VOperation[]; opsRead: boolean; bom: VBomLine[]; bomRead: boolean; hours: number | null; op: string | null; bed: string | null; bedLabel: string | null;
  /** Where the production plan puts it: one place when it is certain, else every place its item is planned at. Null = not planned here. */
  plan: { sure: boolean; places: OrderPlace[] } | null;
};

export type VisualizeData = {
  ready: boolean;
  asOf: string | null;
  today: string;
  stages: { label: string; count: number }[];
  other: number;
  open: number;
  late: number;
  projects: { id: string; label: string }[];
  groups: ProjectGroup[];
  rows: (VOrder & { late: boolean })[];
  total: number;
  page: number;
  pageSize: number;
  slots: BedSlot[];
  hall: { width: number; depth: number };
  floor: FloorOrder[];
  unassigned: number;
  hidden: number;
  resourcesRead: boolean;
  initialOrder: string | null;
};

const EMPTY = (today: string): VisualizeData => ({
  ready: false, asOf: null, today, stages: STAGES.map((label) => ({ label, count: 0 })), other: 0, open: 0, late: 0, projects: [], groups: [], rows: [], total: 0, page: 1,
  pageSize: PAGE_SIZE, slots: [], hall: { width: 40, depth: 24 }, floor: [], unassigned: 0, hidden: 0, resourcesRead: false, initialOrder: null,
});

type Q = { or: (f: string) => Q; eq: (c: string, v: string) => Q; lt: (c: string, v: string) => Q };

function applyFilter<T>(query: T, p: Pick<ListParams, "project" | "stage" | "late" | "q">, today: string, openDefault: boolean): T {
  let q = query as unknown as Q;
  if (p.project) q = q.eq("project_id", p.project);
  if (p.stage !== null) q = q.or(likeOr(STAGE_LIKE[p.stage]));
  else if (openDefault || p.late) q = q.or(OPEN_OR);
  if (p.late) q = q.lt("due_date", today);
  const term = p.q.replace(/[,()*%\\"]/g, " ").trim();
  if (term) q = q.or(`order_ref.ilike.*${term}*,item_ref.ilike.*${term}*,item_name.ilike.*${term}*`);
  return q as unknown as T;
}

async function opsFor(admin: SupabaseClient, tenantId: string, refs: readonly string[]): Promise<VOperation[]> {
  const out: VOperation[] = [];
  const parts = chunk([...new Set(refs)], 100);
  for (let i = 0; i < parts.length; i += 5) {
    const got = await Promise.all(parts.slice(i, i + 5).map((part) =>
      admin.from("erp_production_operations").select("external_id, order_ref, operation_no, operation_id, operation_name, resource_ref, resource_group, hours, status").eq("tenant_id", tenantId).in("order_ref", part).limit(5000)));
    for (const g of got) if (!g.error) out.push(...((g.data ?? []) as VOperation[]));
  }
  return out;
}

const count = async (q: PromiseLike<{ count: number | null; error: { code?: string; message?: string } | null }>): Promise<number> => (await q).count ?? 0;

export async function loadVisualize(admin: SupabaseClient, tenantId: string, p: ListParams, now: Date = new Date()): Promise<VisualizeData> {
  const today = now.toISOString().slice(0, 10);
  const orders = () => admin.from("erp_production_orders");
  const head = () => orders().select("id", { count: "exact", head: true }).eq("tenant_id", tenantId);

  const probe = await head();
  if (probe.error) return EMPTY(today);
  const total = probe.count ?? 0;

  const filterBase = { project: p.project, stage: p.stage, late: p.late, q: p.q };
  const [stageCounts, lateAll, lateFinished, asOfRow, openRows, listRes, groupRows, res] = await Promise.all([
    Promise.all(STAGE_LIKE.map((pat) => count(head().or(likeOr(pat))))),
    count(head().lt("due_date", today)),
    count(head().lt("due_date", today).or(FINISHED_OR)),
    orders().select("as_of").eq("tenant_id", tenantId).order("as_of", { ascending: false }).limit(1),
    applyFilter(orders().select(ORDER_COLS).eq("tenant_id", tenantId), filterBase, today, true).order("due_date", { ascending: true, nullsFirst: false }).limit(OPEN_CAP),
    applyFilter(orders().select(ORDER_COLS, { count: "exact" }).eq("tenant_id", tenantId), filterBase, today, true).order("due_date", { ascending: true, nullsFirst: false })
      .range((Math.max(1, p.page) - 1) * PAGE_SIZE, Math.max(1, p.page) * PAGE_SIZE - 1),
    orders().select("project_id, project_ref, status, due_date").eq("tenant_id", tenantId).or(OPEN_OR).limit(5000),
    readTable<VResource>(admin, "erp_production_resources", "external_id, resource_ref, name, type, resource_group", tenantId, 5000),
  ]);

  const counts = stageCounts;
  const other = Math.max(0, total - counts.reduce((a, b) => a + b, 0));
  const open = Math.max(0, total - counts[5] - counts[6]);
  const late = Math.max(0, lateAll - lateFinished);
  const asOf = ((asOfRow.data ?? [])[0] as { as_of: string | null } | undefined)?.as_of ?? null;

  // The opened order is drawn first, so the per-bed and total caps can never leave it off the floor.
  let floorBase = ((openRows.data ?? []) as VOrder[]).filter((o) => stageOf(o.status) !== null);
  if (p.order) {
    let picked = floorBase.find((o) => o.id === p.order);
    if (!picked) {
      const { data: one } = await orders().select(ORDER_COLS).eq("tenant_id", tenantId).eq("id", p.order).maybeSingle();
      if (one && stageOf((one as VOrder).status) !== null) picked = one as VOrder;
    }
    if (picked) floorBase = [picked, ...floorBase.filter((o) => o.id !== picked!.id)];
  }
  const listRows = (listRes.data ?? []) as VOrder[];
  const groupSrc = (groupRows.data ?? []) as (VOrder & { project_ref: string | null })[];

  const projectIds = [...new Set([...groupSrc, ...floorBase, ...listRows].map((o) => o.project_id).filter((x): x is string => !!x))];
  const labels = new Map<string, string>();
  for (const part of chunk(projectIds, 200)) {
    const { data } = await admin.from("contract_projects").select("id, name, ref").eq("tenant_id", tenantId).in("id", part);
    for (const r of (data ?? []) as { id: string; name: string | null; ref: string | null }[]) labels.set(r.id, r.name ?? r.ref ?? "Project");
  }

  const [ops, planned] = await Promise.all([opsFor(admin, tenantId, floorBase.map((o) => o.order_ref)), planPlacesOfOrders(admin, tenantId, floorBase)]);
  // D365's route job names a work centre; the table a piece is really cast on comes from the production plan.
  const tableNames = new Map(res.rows.map((r) => [r.resource_ref, r.name?.trim() || r.resource_ref]));
  const planTables = [...new Set(floorBase.map((o) => tableOf(planned.get(o.id))).filter((x): x is string => !!x))].map((id) => ({ id, label: tableNames.get(id) ?? id }));
  const routeBeds = bedsFrom(res.rows, ops), planIds = new Set(planTables.map((b) => b.id));
  const beds = [...planTables.sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true })), ...routeBeds.filter((b) => !planIds.has(b.id))];
  const bedIds = new Set(beds.map((b) => b.id));
  const perBed = new Map<string, number>();
  let hidden = 0, unassigned = 0;
  const floor: FloorOrder[] = [];
  for (const o of floorBase) {
    const table = tableOf(planned.get(o.id));
    const bedId = table ?? bedOfOrder(o.order_ref, ops, bedIds);
    const base = { ...o, stage: stageOf(o.status) as StageIndex, late: isLateOrder(o, today), hours: plannedHours(o.order_ref, ops), op: operationLabel(o.order_ref, ops) };
    if (!bedId) {
      unassigned++;
      if (floor.filter((f) => f.bed === UNASSIGNED_BED).length < UNASSIGNED_CAP) floor.push({ ...base, bed: UNASSIGNED_BED });
      else hidden++;
      continue;
    }
    const n = perBed.get(bedId) ?? 0;
    if (n >= PER_BED) { hidden++; continue; }
    perBed.set(bedId, n + 1);
    floor.push({ ...base, bed: bedId });
  }
  const usedBeds = beds.filter((b) => perBed.has(b.id) || beds.length <= 60);
  const layoutInput = unassigned > 0 ? [...usedBeds, { id: UNASSIGNED_BED, label: "Unassigned" }] : usedBeds;
  const { slots, width, depth } = layoutBeds(layoutInput);

  return {
    ready: true, asOf, today, stages: STAGES.map((label, i) => ({ label, count: counts[i] })), other, open, late,
    projects: [...labels].map(([id, label]) => ({ id, label })).sort((a, b) => a.label.localeCompare(b.label)),
    groups: groupByProject(groupSrc, labels, today), rows: listRows.map((o) => ({ ...o, late: isLateOrder(o, today) })), total: listRes.count ?? 0,
    page: Math.max(1, p.page), pageSize: PAGE_SIZE, slots, hall: { width, depth }, floor, unassigned, hidden, resourcesRead: res.rows.length > 0, initialOrder: p.order,
  };
}

/** One order's detail, read when somebody opens it. The BOM is the item's active BOM (the read stores it per item); no row means "not linked yet". */
export async function loadOrderDetail(admin: SupabaseClient, tenantId: string, id: string, now: Date = new Date()): Promise<OrderDetail | null> {
  const today = now.toISOString().slice(0, 10);
  const { data } = await admin.from("erp_production_orders").select(ORDER_COLS).eq("id", id).eq("tenant_id", tenantId).maybeSingle();
  const order = data as VOrder | null;
  if (!order) return null;
  const itemRef = order.item_ref ?? "";
  const suffixes: string[] = [];
  const parts = itemRef.trim().split("-");
  for (let i = 1; i < parts.length; i++) suffixes.push(parts.slice(i).join("-"));

  const [opsRes, bomRes, dwRes, projRes, resRes, planned] = await Promise.all([
    admin.from("erp_production_operations").select("external_id, order_ref, operation_no, operation_id, operation_name, resource_ref, resource_group, hours, status").eq("tenant_id", tenantId).eq("order_ref", order.order_ref).limit(500),
    itemRef ? admin.from("erp_production_bom_lines").select("external_id, order_ref, line_no, item_ref, item_name, qty, unit, qty_remaining").eq("tenant_id", tenantId).eq("order_ref", itemRef).limit(500) : Promise.resolve({ data: [], error: null }),
    suffixes.length ? admin.from("drawings").select("id, drawing_no").eq("tenant_id", tenantId).is("archived_at", null).in("drawing_no", suffixes).limit(50) : Promise.resolve({ data: [], error: null }),
    order.project_id ? admin.from("contract_projects").select("name, ref").eq("tenant_id", tenantId).eq("id", order.project_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
    admin.from("erp_production_resources").select("resource_ref, name, type").eq("tenant_id", tenantId).limit(5000),
    planPlacesOfOrders(admin, tenantId, [order]),
  ]);
  const ops = opsRes.error ? [] : ((opsRes.data ?? []) as VOperation[]);
  const bom = bomRes.error ? [] : ((bomRes.data ?? []) as VBomLine[]);
  const resources = resRes.error ? [] : ((resRes.data ?? []) as VResource[]);
  const bedList = bedsFrom(resources.map((r) => ({ ...r, external_id: r.resource_ref, resource_group: null })), ops);
  const place = planned.get(order.id) ?? null, table = tableOf(place ?? undefined);
  const bed = table ?? bedOfOrder(order.order_ref, ops, new Set(bedList.map((b) => b.id)));
  const proj = projRes.data as { name: string | null; ref: string | null } | null;
  return {
    order, late: isLateOrder(order, today), projectLabel: proj ? proj.name ?? proj.ref : null,
    drawing: matchDrawing(order.item_ref, (dwRes.data ?? []) as { id: string; drawing_no: string }[]),
    ops: ops.sort((a, b) => Number(a.operation_no ?? 0) - Number(b.operation_no ?? 0)), opsRead: ops.length > 0, bom, bomRead: bom.length > 0,
    hours: plannedHours(order.order_ref, ops), op: operationLabel(order.order_ref, ops), bed, bedLabel: bed ? bedList.find((b) => b.id === bed)?.label ?? resources.find((r) => r.resource_ref === bed)?.name?.trim() ?? bed : null,
    plan: place ? { sure: place.sure, places: place.places } : null,
  };
}
