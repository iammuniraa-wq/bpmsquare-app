import type { PlanEntry, PlanItem, PlanMould } from "./types";

// Ready-made rows for the tests of the production plan: one mould, one panel, one planned piece, each with whatever a test changes.

export const mould = (p: Partial<PlanMould> = {}): PlanMould => ({
  id: "m1", name: "Table 14 mould A", kind: "Casting table", accepts: [], capacity_hours: 8, erp_id: null, sort_order: 0, active: true, board: "precast",
  table_no: 14, slot: "A", bay: null, casts_per_day: 1, length_m: null, down_from: null, down_to: null, down_note: null, ...p,
});

export const item = (p: Partial<PlanItem> = {}): PlanItem => ({
  id: "i1", sku: "IPL-1", project_id: "p1", project_name: "Block B2", drawing_id: "d1", drawing_no: "D-1", rev_label: "0", type_code: "IPL", type_name: "Insulated panel",
  pieces: 5, planned: 0, remaining: 5, hours: 6, hours_known: true, volume_m3: 3, steel_t: 0.2, lock: null, lock_why: null, board: "precast",
  shape: { width_mm: 5000, height_mm: 3400, thickness_mm: 250, openings: [], strands: null }, sources: {}, building: "B2", level: "1", side: "Elevation 3", need_by: null, group_key: null,
  states: ".....", ...p,
});

export const entry = (p: Partial<PlanEntry> = {}): PlanEntry => ({
  id: "e1", project_id: "p1", element_item_id: "i1", piece_no: 1, mould_id: "m1", plan_date: "2026-12-22", hours: 6, volume_m3: 3, steel_t: 0.2, status: "planned",
  erp_state: null, erp_order_ref: null, erp_error: null, slot_no: 1, length_m: null, thickness_mm: null, strands: null, cast_at: null, source: "user", sku: "IPL-1", drawing_no: "D-1", ...p,
});
