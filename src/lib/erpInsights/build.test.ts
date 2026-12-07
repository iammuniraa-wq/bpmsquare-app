import { describe, expect, it } from "vitest";
import { buildEiData, weekStart, type BuildInput } from "./build";
import { DEFAULT_FINISHED_STATUSES } from "./pure";
import { EI_TIPS } from "./tips";
import { tipTextProblems } from "@/lib/infoTip";

const NOW = new Date("2026-12-07T10:00:00Z");
const P1 = { id: "p1", ref: "PRJ-1", name: "Tower A", erp_id: "P26/29", customer: "Samsung" };
const P2 = { id: "p2", ref: null, name: "Depot", erp_id: "P24/05", customer: null };
const ok = { linked: true, last_ok_at: "2026-12-07T02:00:00Z", last_status: "ok" as const, row_count: 5, updated_at: "2026-12-07T02:00:00Z" };

const base = (over: Partial<BuildInput> = {}): BuildInput => ({
  orders: [], reqs: [], projects: [P1, P2], states: [ok], finished: DEFAULT_FINISHED_STATUSES, now: NOW, sample: false, isAdmin: true, truncated: false, ...over,
});
const ord = (ref: string, over: Record<string, unknown> = {}) => ({ project_id: "p1", order_ref: ref, item_ref: "I1", status: "Scheduled", due_date: "2026-12-20", ...over }) as BuildInput["orders"][number];

describe("block 1: orders by status", () => {
  it("counts per status in the order F&O walks them and marks the finished ones", () => {
    const d = buildEiData(base({ orders: [ord("1", { status: "Ended" }), ord("2"), ord("3", { status: "Created" }), ord("4")] }));
    expect(d.statuses.map((s) => `${s.status}:${s.count}`)).toEqual(["Created:1", "Scheduled:2", "Ended:1"]);
    expect(d.statuses.find((s) => s.status === "Ended")?.finished).toBe(true);
    expect(d.totalOrders).toBe(4);
  });
});

describe("block 2: late orders", () => {
  it("counts open orders past their date, oldest first, five at most, with the project label", () => {
    const orders = Array.from({ length: 7 }, (_, n) => ord(`L${n}`, { due_date: `2026-11-0${n + 1}` }));
    const d = buildEiData(base({ orders: [...orders, ord("DONE", { status: "Ended", due_date: "2026-01-01" }), ord("NODATE", { due_date: null }), ord("FUTURE")] }));
    expect(d.late.count).toBe(7);
    expect(d.late.rows).toHaveLength(5);
    expect(d.late.rows[0]).toMatchObject({ orderRef: "L0", projectLabel: "PRJ-1 Tower A", daysLate: 36 });
  });
});

describe("block 3: requested against produced", () => {
  it("counts per project the requirements, those with an order and those finished", () => {
    const reqs = [{ project_id: "p1", item_ref: "I1" }, { project_id: "p1", item_ref: "I2" }, { project_id: "p1", item_ref: "I3" }, { project_id: "p2", item_ref: "X" }] as BuildInput["reqs"];
    const orders = [ord("a", { item_ref: "I1", status: "Ended" }), ord("b", { item_ref: "I2" })];
    const d = buildEiData(base({ reqs, orders }));
    expect(d.progress[0]).toMatchObject({ id: "p1", requested: 3, withOrder: 2, ended: 1, label: "PRJ-1 Tower A" });
    expect(d.progress[1]).toMatchObject({ id: "p2", requested: 1, withOrder: 0, ended: 0 });
  });
  it("an item with a finished order and an open one is not finished", () => {
    const d = buildEiData(base({ reqs: [{ project_id: "p1", item_ref: "I1" }] as BuildInput["reqs"], orders: [ord("a", { item_ref: "I1", status: "Ended" }), ord("b", { item_ref: "I1" })] }));
    expect(d.progress[0]).toMatchObject({ withOrder: 1, ended: 0 });
  });
});

describe("the other blocks' figures", () => {
  it("ranks projects by open orders", () => {
    const d = buildEiData(base({ orders: [ord("1"), ord("2"), ord("3", { project_id: "p2", due_date: "2026-11-01" })] }));
    expect(d.byProject.map((p) => `${p.id}:${p.open}:${p.late}`)).toEqual(["p1:2:0", "p2:1:1"]);
  });
  it("puts due dates into eight weeks from this Monday", () => {
    expect(weekStart(NOW)).toBe("2026-12-07");
    const d = buildEiData(base({ orders: [ord("1", { due_date: "2026-12-09" }), ord("2", { due_date: "2026-12-20" }), ord("3", { due_date: "2027-03-01" }), ord("4", { due_date: "2026-12-10", status: "Ended" })], reqs: [{ project_id: "p1", item_ref: "I", requested_date: "2026-12-08" }] as BuildInput["reqs"] }));
    expect(d.weeks).toHaveLength(8);
    expect(d.weeks[0]).toMatchObject({ orders: 1, requirements: 1 });
    expect(d.weeks[1].orders).toBe(1);
    expect(d.weeks.reduce((t, w) => t + w.orders, 0)).toBe(2);
  });
  it("makes one snapshot row per project with the ended share and the trend", () => {
    const d = buildEiData(base({ orders: [ord("1", { status: "Ended" }), ord("2")], previousOpen: new Map([["p1", 4]]) }));
    expect(d.snapshot[0]).toMatchObject({ id: "p1", customer: "Samsung", contract: "P26/29", orders: 2, endedShare: 0.5, trend: -3 });
    expect(d.snapshot[1]).toMatchObject({ id: "p2", orders: 0, endedShare: null, trend: null });
  });
});

describe("states", () => {
  it("is Not connected before any read, never a zero", () => {
    expect(buildEiData(base({ states: [] })).state).toBe("not_connected");
    expect(buildEiData(base({ states: [{ ...ok, last_ok_at: null, last_status: null }] })).state).toBe("not_connected");
  });
  it("is Nothing posted for a good read with no rows, Stale when old, Failed when the latest run failed (keeping the last good time)", () => {
    expect(buildEiData(base({ states: [{ ...ok, row_count: 0 }] })).state).toBe("nothing_posted");
    expect(buildEiData(base({ states: [{ ...ok, last_ok_at: "2026-12-01T02:00:00Z" }] })).state).toBe("stale");
    const failed = buildEiData(base({ states: [{ ...ok, last_status: "failed" }] }));
    expect(failed.state).toBe("failed");
    expect(failed.asOf).toBe("2026-12-07T02:00:00Z");
    expect(buildEiData(base()).state).toBe("live");
  });
});

describe("tips", () => {
  it("hold to the InfoTip limit", () => {
    for (const [k, t] of Object.entries(EI_TIPS)) expect({ k, problems: tipTextProblems(t) }).toEqual({ k, problems: [] });
  });
});
