import { describe, expect, it } from "vitest";
import { buildD365Page, finishedRecently, isStale, viewOf } from "./d365";
import { DEFAULT_FINISHED_STATUSES } from "@/lib/erpInsights/pure";

const NOW = new Date("2026-12-09T10:00:00Z"); // a Wednesday; the week starts 2026-12-07
const FIN = DEFAULT_FINISHED_STATUSES;
const o = (project_id: string | null, order_ref: string, status: string, due_date: string | null, item_ref: string | null = null) => ({ project_id, order_ref, item_ref, status, due_date });

const orders = [
  o("a", "1", "Created", "2026-11-01", "X1"),
  o("a", "2", "StartedUp", "2026-12-10", "X2"),
  o("a", "3", "Ended", "2026-11-25", "X3"),
  o("a", "4", "Ended", "2026-06-01", "X4"),
  o("b", "5", "Released", "2026-12-17", "Y1"),
  o("b", "6", "Ended", "2026-12-01", "Y2"),
  o(null, "7", "Created", null),
];
const reqs = [
  { project_id: "a", item_ref: "X1", requested_date: "2026-12-08" },
  { project_id: "a", item_ref: "X3", requested_date: "2026-12-15" },
  { project_id: "a", item_ref: "ZZ", requested_date: null },
  { project_id: "b", item_ref: "Y2", requested_date: "2026-12-16" },
];
const projects = [
  { id: "a", ref: "CPR-1", name: "Alpha", erp_id: "P1", customer: "C1" },
  { id: "b", ref: "CPR-2", name: "Beta", erp_id: null, customer: null },
];
const page = buildD365Page({
  orders, reqs, projects, finished: FIN, now: NOW, sample: false, isAdmin: false, truncated: false,
  states: [{ linked: true, last_ok_at: "2026-12-09T08:00:00Z", last_status: "ok", row_count: 7 }],
});

describe("D365 home aggregation", () => {
  it("counts status, open, late and finished for all and per project", () => {
    expect(page.all.statuses.map((s) => [s.status, s.count])).toEqual([["Created", 2], ["Released", 1], ["StartedUp", 1], ["Ended", 3]]);
    expect(page.all.kpis.open).toBe(4);
    expect(page.all.kpis.late).toBe(1);
    expect(page.views.a.kpis).toMatchObject({ open: 2, late: 1 });
    expect(page.views.b.kpis).toMatchObject({ open: 1, late: 0 });
    expect(page.views.a.late.rows.map((r) => [r.orderRef, r.daysLate])).toEqual([["1", 38]]);
  });
  it("finished in the last 30 days uses the delivery date of finished orders only", () => {
    const m = finishedRecently(orders, FIN, "2026-12-09");
    expect(m.get(null)).toBe(2);
    expect(m.get("a")).toBe(1);
    expect(page.views.b.kpis.finished30).toBe(1);
  });
  it("splits requirement lines into no order, in production and finished, and counts open ones", () => {
    const a = page.base.progress.find((p) => p.id === "a")!;
    expect(a).toMatchObject({ requested: 3, noOrder: 1, inProduction: 1, finished: 1 });
    expect(page.views.a.kpis.reqOpen).toBe(2);
    expect(page.all.kpis.reqOpen).toBe(2);
  });
  it("buckets due orders and requirement lines per week, open orders only", () => {
    expect(page.all.weeks).toHaveLength(8);
    expect(page.all.weeks[0]).toMatchObject({ start: "2026-12-07", orders: 1, requirements: 1 });
    expect(page.all.weeks[1]).toMatchObject({ start: "2026-12-14", orders: 1, requirements: 2 });
    expect(page.views.b.weeks[1]).toMatchObject({ orders: 1, requirements: 1 });
  });
  it("lists projects D365 id first and picks the view by project", () => {
    expect(page.base.projects.map((p) => p.label)).toEqual(["P1", "CPR-2"]);
    expect(viewOf(page, "b")).toBe(page.views.b);
    expect(viewOf(page, "nope")).toBe(page.all);
    expect(viewOf(page, null)).toBe(page.all);
  });
  it("marks a read older than a day, or never made, as stale", () => {
    expect(isStale("2026-12-09T08:00:00Z", NOW)).toBe(false);
    expect(isStale("2026-12-08T09:00:00Z", NOW)).toBe(true);
    expect(isStale(null, NOW)).toBe(true);
  });
});
