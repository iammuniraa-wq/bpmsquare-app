import { describe, expect, it } from "vitest";
import { boardCounts, dayTotals, projectPlanSummary } from "./summary";
import type { PlanEntry, PlanItem, PlanMould } from "./types";

const mould = (id: string, capacity_hours: number, active = true): PlanMould => ({ id, name: id, kind: "Bay", accepts: [], capacity_hours, erp_id: null, sort_order: 0, active });
const entry = (id: string, p: Partial<PlanEntry> = {}): PlanEntry => ({
  id, project_id: "p1", element_item_id: "i1", piece_no: 1, mould_id: "m1", plan_date: "2026-12-21", hours: 4, volume_m3: 2, steel_t: 0.5, status: "planned",
  erp_state: null, erp_order_ref: null, erp_error: null, sku: "W-1", drawing_no: null, ...p,
});
const item = (id: string, p: Partial<PlanItem> = {}): PlanItem => ({
  id, sku: id, project_id: "p1", project_name: "P", drawing_id: null, drawing_no: null, rev_label: null, type_code: null, pieces: 4, planned: 0, remaining: 4,
  hours: 4, hours_known: true, volume_m3: null, steel_t: null, lock: null, lock_why: null, ...p,
});

describe("the footer rows", () => {
  it("sums hours, pieces, concrete and steel per day against the active moulds", () => {
    const t = dayTotals([entry("a"), entry("b", { piece_no: 2, steel_t: null }), entry("c", { plan_date: "2026-12-22" })], [mould("m1", 8), mould("m2", 16), mould("off", 99, false)], ["2026-12-21", "2026-12-22"]);
    expect(t[0]).toEqual({ day: "2026-12-21", hours: 8, capacity: 24, pieces: 2, concrete: 4, steel: 0.5 });
    expect(t[1].pieces).toBe(1);
  });
});

describe("the header figures", () => {
  it("counts the week's pieces by state and the unplanned ones, locked apart", () => {
    const c = boardCounts([entry("a"), entry("b", { status: "released" }), entry("c", { status: "cast" })], [item("x", { remaining: 3 }), item("y", { remaining: 2, lock: "Drawing not approved" })]);
    expect(c).toEqual({ planned: 1, released: 1, cast: 1, repair: 0, toPlan: 3, waiting: 2 });
  });
});

describe("a project's pieces", () => {
  it("puts each piece in exactly one state and groups the planned ones by week", () => {
    const s = projectPlanSummary(
      [entry("a", { status: "cast", plan_date: "2026-12-14" }), entry("b", { status: "released" }), entry("c"), entry("d", { plan_date: "2026-12-29" })],
      [item("x", { remaining: 5 }), item("y", { remaining: 2, lock: "Drawing not approved" })],
    );
    expect(s).toMatchObject({ total: 11, cast: 1, released: 1, planned: 2, toPlan: 5, waiting: 2 });
    expect(s.cast + s.released + s.planned + s.repair + s.toPlan + s.waiting).toBe(s.total);
    expect(s.weeks.map((w) => w.weekStart)).toEqual(["2026-12-13", "2026-12-20", "2026-12-27"]);
    expect(s.weeks[1]).toMatchObject({ released: 1, planned: 1 });
  });
});
