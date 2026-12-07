import { describe, expect, it } from "vitest";
import { tipTextProblems } from "@/lib/infoTip";
import { PV_TIPS } from "./tips";
import {
  autoGrid, bedOfOrder, bedsFrom, layoutBeds, operationLabel, plannedHours, filterOrders, groupByProject, isLateOrder, mapBomLine, mapOperation, mapResource, matchDrawing, stageCounts, stageOf, type VOrder,
} from "./pure";

const order = (o: Partial<VOrder>): VOrder => ({
  id: "x", order_ref: "PO1", project_ref: null, project_id: null, item_ref: null, item_name: null, status: "Started", qty: 1, qty_remaining: 1, due_date: null, started_at: null, ...o,
});

describe("production visualize: pure", () => {
  it("maps F&O statuses to the seven stages", () => {
    expect(stageOf("Created")).toBe(0);
    expect(stageOf("StartedUp")).toBe(4);
    expect(stageOf("Completed")).toBe(6);
    expect(stageOf("Weird")).toBeNull();
    const { counts, other } = stageCounts([order({ status: "Created" }), order({ status: "Created" }), order({ status: "Weird" })]);
    expect(counts[0]).toBe(2);
    expect(other).toBe(1);
  });

  it("uses isLate: past delivery and not finished", () => {
    expect(isLateOrder({ status: "Started", due_date: "2026-01-01" }, "2026-12-07")).toBe(true);
    expect(isLateOrder({ status: "Completed", due_date: "2026-01-01" }, "2026-12-07")).toBe(false);
    expect(isLateOrder({ status: "Started", due_date: null }, "2026-12-07")).toBe(false);
  });

  it("filters by project, stage and late, and groups by project", () => {
    const list = [
      order({ id: "a", project_id: "p1", status: "Started", due_date: "2026-01-01" }),
      order({ id: "b", project_id: "p1", status: "Completed", due_date: "2026-01-01" }),
      order({ id: "c", project_id: "p2", status: "Created" }),
    ];
    expect(filterOrders(list, { late: true }, "2026-12-07").map((o) => o.id)).toEqual(["a"]);
    expect(filterOrders(list, { project: "p2" }, "2026-12-07").map((o) => o.id)).toEqual(["c"]);
    expect(filterOrders(list, { stage: 6 }, "2026-12-07").map((o) => o.id)).toEqual(["b"]);
    const g = groupByProject(list, new Map([["p1", "One"]]), "2026-12-07");
    expect(g[0]).toMatchObject({ label: "One", open: 1, late: 1, finished: 1 });
  });

  it("matches the drawing a production item ends with, and nothing else", () => {
    const dw = [{ id: "d1", drawing_no: "V1AM-MO-IPL-2012" }, { id: "d2", drawing_no: "OTHER" }];
    expect(matchDrawing("P26/29-V1AM-MO-IPL-2012", dw)?.id).toBe("d1");
    expect(matchDrawing("P26/29-V1AM-MO-IPL-9999", dw)).toBeNull();
    expect(matchDrawing(null, dw)).toBeNull();
  });

  it("lays beds on a centred auto grid, from resources, else from route operations", () => {
    const beds = bedsFrom([{ external_id: "B2", resource_ref: "B2", name: null, type: null, resource_group: null }, { external_id: "B1", resource_ref: "B1", name: "Bed 1", type: null, resource_group: null }], []);
    expect(beds.map((b) => b.id)).toEqual(["B1", "B2"]);
    expect(bedsFrom([], [{ resource_ref: "T9" }, { resource_ref: null }]).map((b) => b.id)).toEqual(["T9"]);
    const grid = autoGrid(Array.from({ length: 5 }, (_, i) => ({ id: `B${i}`, label: `B${i}` })));
    expect(new Set(grid.map((s) => `${s.col},${s.row}`)).size).toBe(5);
    expect(Math.max(...grid.map((s) => s.col))).toBe(2);
    expect(autoGrid([])).toEqual([]);
  });

  it("puts an order on the bed of its first open operation", () => {
    const ops = [
      { external_id: "1", order_ref: "PO1", operation_no: "10", operation_id: null, operation_name: null, resource_ref: "B1", resource_group: null, hours: 1, status: "Ended" },
      { external_id: "2", order_ref: "PO1", operation_no: "20", operation_id: null, operation_name: null, resource_ref: "B2", resource_group: null, hours: 1, status: "Created" },
    ];
    expect(bedOfOrder("PO1", ops)).toBe("B2");
    expect(bedOfOrder("PO2", ops)).toBeNull();
  });

  it("maps the new reads through the catalog field names", () => {
    const op = mapOperation({ A: "PO1", B: "10", C: "Cast", D: "BED-3", E: 2.5 }, { order_ref: "A", operation_no: "B", operation_name: "C", resource_ref: "D", hours: "E" });
    expect(op).toMatchObject({ order_ref: "PO1", resource_ref: "BED-3", hours: 2.5, external_id: "PO1|10" });
    expect(mapOperation({}, { order_ref: "A" })).toBeNull();
    expect(mapBomLine({ A: "I1", L: "1", Q: "4" }, { order_ref: "A", line_no: "L", qty: "Q" })?.qty).toBe(4);
    expect(mapResource({ R: "B1", N: "Bed 1" }, { resource_ref: "R", name: "N" })?.name).toBe("Bed 1");
  });

  it("keeps every explanation within the InfoTip limit", () => {
    for (const [k, v] of Object.entries(PV_TIPS)) expect(tipTextProblems(v), k).toEqual([]);
  });

  it("keeps only machines that a route job uses as beds, and labels the next open operation", () => {
    const r = (id: string, type: string) => ({ external_id: id, resource_ref: id, name: null, type, resource_group: null });
    const ops = [
      { external_id: "1", order_ref: "PO1", operation_no: "10", operation_id: null, operation_name: null, resource_ref: "PC Form", resource_group: null, hours: 2, status: "Ended" },
      { external_id: "2", order_ref: "PO1", operation_no: "20", operation_id: null, operation_name: null, resource_ref: "P201", resource_group: null, hours: 3.5, status: "Created" },
    ];
    const beds = bedsFrom([r("P201", "Machine"), r("Joe", "Personnel"), r("Idle", "Machine")], ops);
    expect(beds.map((b) => b.id)).toEqual(["P201"]);
    expect(bedOfOrder("PO1", ops, new Set(["P201"]))).toBe("P201");
    expect(operationLabel("PO1", ops)).toBe("20 – P201");
    expect(plannedHours("PO1", ops)).toBe(5.5);
    expect(layoutBeds(beds).slots).toHaveLength(1);
  });
});
