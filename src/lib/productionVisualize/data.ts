import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { readTable } from "@/lib/erpInsights/rows";
import { isSchemaPending } from "@/lib/marketing/pending";
import {
  STAGES, autoGrid, bedOfOrder, bedsFrom, filterOrders, groupByProject, isFinishedOrder, isLateOrder, matchDrawing, stageCounts, stageOf,
  type BedSlot, type OrderFilter, type ProjectGroup, type StageIndex, type VBomLine, type VOperation, type VOrder, type VResource,
} from "./pure";

// Reads for Visualize production orders. Server only, service role: every query names the tenant (the caller has already passed
// requireTenantUser, the feature and the workcenter check). A table that migration 0275 has not created yet reads as "not read yet", never an error.

const PAGE_SIZE = 25;
const FLOOR_CAP = 300;
const ORDER_COLS = "id, order_ref, project_ref, project_id, item_ref, item_name, status, qty, qty_remaining, due_date, started_at, as_of";

export type FloorOrder = { id: string; order_ref: string; stage: StageIndex; late: boolean; bed: string | null; item_name: string | null };

export type ListParams = { project: string | null; stage: StageIndex | null; late: boolean; q: string; page: number; order: string | null };

export type Selected = {
  order: VOrder; late: boolean; projectLabel: string | null; drawing: { id: string; drawing_no: string } | null;
  ops: VOperation[]; bom: VBomLine[]; bomRead: boolean; opsRead: boolean;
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
  floor: FloorOrder[];
  resourcesRead: boolean;
  selected: Selected | null;
};

const EMPTY = (today: string): VisualizeData => ({
  ready: false, asOf: null, today, stages: STAGES.map((label) => ({ label, count: 0 })), other: 0, open: 0, late: 0, projects: [], groups: [], rows: [], total: 0, page: 1,
  pageSize: PAGE_SIZE, slots: [], floor: [], resourcesRead: false, selected: null,
});

async function safeAll<T>(admin: SupabaseClient, tenantId: string, table: "erp_production_operations" | "erp_production_resources", cols: string): Promise<{ rows: T[]; read: boolean }> {
  const r = await readTable<T>(admin, table, cols, tenantId, 20_000);
  return { rows: r.rows, read: !r.pending && r.rows.length > 0 };
}

export async function loadVisualize(admin: SupabaseClient, tenantId: string, p: ListParams, now: Date = new Date()): Promise<VisualizeData> {
  const today = now.toISOString().slice(0, 10);
  const orders = await readTable<VOrder & { as_of: string | null }>(admin, "erp_production_orders", ORDER_COLS, tenantId);
  if (orders.pending) return EMPTY(today);
  const all = orders.rows;

  const ids = [...new Set(all.map((o) => o.project_id).filter((x): x is string => !!x))];
  const labels = new Map<string, string>();
  for (let i = 0; i < ids.length; i += 200) {
    const { data } = await admin.from("contract_projects").select("id, name, ref").eq("tenant_id", tenantId).in("id", ids.slice(i, i + 200));
    for (const r of (data ?? []) as { id: string; name: string | null; ref: string | null }[]) labels.set(r.id, r.name ?? r.ref ?? "Project");
  }

  const { counts, other } = stageCounts(all);
  const open = all.filter((o) => !isFinishedOrder(o));
  const late = open.filter((o) => isLateOrder(o, today)).length;
  const asOf = all.reduce<string | null>((m, o) => (o.as_of && (!m || o.as_of > m) ? o.as_of : m), null);

  const filter: OrderFilter = { project: p.project, stage: p.stage, late: p.late, q: p.q };
  const filtered = filterOrders(all, filter, today).sort((a, b) => Number(isLateOrder(b, today)) - Number(isLateOrder(a, today)) || (a.due_date ?? "9").localeCompare(b.due_date ?? "9"));
  const page = Math.max(1, Math.min(p.page, Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))));
  const rows = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map((o) => ({ ...o, late: isLateOrder(o, today) }));

  const ops = await safeAll<VOperation>(admin, tenantId, "erp_production_operations", "external_id, order_ref, operation_no, operation_id, operation_name, resource_ref, resource_group, hours, status");
  const res = await safeAll<VResource>(admin, tenantId, "erp_production_resources", "external_id, resource_ref, name, type, resource_group");
  const beds = bedsFrom(res.rows, ops.rows);
  const slots = autoGrid(beds);
  const bedIds = new Set(beds.map((b) => b.id));
  const floor: FloorOrder[] = open.filter((o) => { const s = stageOf(o.status); return s !== null && s >= 2 && s <= 4; }).slice(0, FLOOR_CAP).map((o) => {
    const bed = bedOfOrder(o.order_ref, ops.rows);
    return { id: o.id, order_ref: o.order_ref, stage: stageOf(o.status) as StageIndex, late: isLateOrder(o, today), bed: bed && bedIds.has(bed) ? bed : null, item_name: o.item_name };
  });

  let selected: Selected | null = null;
  const sel = p.order ? all.find((o) => o.id === p.order) : undefined;
  if (sel) {
    const bomRes = await admin.from("erp_production_bom_lines").select("external_id, order_ref, line_no, item_ref, item_name, qty, unit, qty_remaining").eq("tenant_id", tenantId).eq("order_ref", sel.item_ref ?? "").limit(500);
    const bomRead = !isSchemaPending(bomRes.error) && !bomRes.error;
    const { data: dw } = await admin.from("drawings").select("id, drawing_no").eq("tenant_id", tenantId).is("archived_at", null).limit(20_000);
    selected = {
      order: sel, late: isLateOrder(sel, today), projectLabel: sel.project_id ? labels.get(sel.project_id) ?? null : null,
      drawing: matchDrawing(sel.item_ref, (dw ?? []) as { id: string; drawing_no: string }[]),
      ops: ops.rows.filter((o) => o.order_ref === sel.order_ref), bom: bomRead ? ((bomRes.data ?? []) as VBomLine[]) : [], bomRead: bomRead && (bomRes.data?.length ?? 0) > 0, opsRead: ops.read,
    };
  }

  return {
    ready: true, asOf, today, stages: STAGES.map((label, i) => ({ label, count: counts[i] })), other, open: open.length, late,
    projects: [...labels].map(([id, label]) => ({ id, label })).sort((a, b) => a.label.localeCompare(b.label)),
    groups: groupByProject(all, labels, today), rows, total: filtered.length, page, pageSize: PAGE_SIZE, slots, floor, resourcesRead: res.read, selected,
  };
}
