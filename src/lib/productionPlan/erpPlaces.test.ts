import { describe, expect, it } from "vitest";
import { GROUP_TYPE, placeOf, plantFromErp, rangeLinks, sharedTables, splitPlaces, suggestBay } from "./erpPlaces";
import { mouldLabel, tableLabel } from "./rules";
import { ordersOfEntry, placesOfOrders, tableOf, type PlacedPiece } from "./orderPlaces";
import type { PlanMould } from "./types";

const mould = (over: Partial<PlanMould>): PlanMould => ({
  id: "m", name: "x", kind: "Casting table", accepts: [], capacity_hours: 8, erp_id: null, erp_bay: null, sort_order: 0, active: true, board: "precast",
  table_no: null, slot: null, bay: null, casts_per_day: 1, length_m: null, down_from: null, down_to: null, down_note: null, ...over,
});
const res = (resource_ref: string, type: string | null = "Machine") => ({ resource_ref, name: null, type });
const places = splitPlaces([res("T302A"), res("T301A"), res("T301B"), res("BED-02"), res("BED-01"), res("00000", "Personnel"), res("BAY-3", GROUP_TYPE), res("BAY-1", GROUP_TYPE), res("PC Forming", GROUP_TYPE)]);

describe("the places D365 knows", () => {
  it("splits tables and bays, sorted, without people", () => {
    expect(places.tables.map((p) => p.id)).toEqual(["BED-01", "BED-02", "T301A", "T301B", "T302A"]);
    expect(places.bays.map((p) => p.id)).toEqual(["BAY-1", "BAY-3", "PC Forming"]);
    expect(splitPlaces([res("T1", null)]).tables).toHaveLength(1);
  });
  it("finds a place whatever the case and never makes one up", () => {
    expect(placeOf(places.tables, " t301a ")?.id).toBe("T301A");
    expect(placeOf(places.tables, "T999")).toBeNull();
    expect(placeOf(places.tables, "")).toBeNull();
  });
  it("suggests the bay from the mould's own bay or the table number", () => {
    expect(suggestBay("T301A", places.bays)).toBe("BAY-3");
    expect(suggestBay("BED-01", places.bays, "Bay 1")).toBe("BAY-1");
    expect(suggestBay("BED-01", places.bays)).toBeNull();
    expect(suggestBay("T413C", places.bays)).toBeNull();
    expect(suggestBay("501", places.bays)).toBeNull();
  });
});

describe("linking a run of moulds", () => {
  const tables = [mould({ id: "1a", table_no: 1, slot: "A" }), mould({ id: "1b", table_no: 1, slot: "B" }), mould({ id: "2a", table_no: 2, slot: "A" }), mould({ id: "2b", table_no: 2, slot: "B" }), mould({ id: "9a", table_no: 9, slot: "A" })];
  it("counts on from the first D365 table and names what D365 does not have", () => {
    const r = rangeLinks(tables, { kind: "tables", from: 1, to: 2, first: "T301" }, places);
    expect(r.links).toEqual([{ id: "1a", erp_id: "T301A", erp_bay: "BAY-3" }, { id: "1b", erp_id: "T301B", erp_bay: "BAY-3" }, { id: "2a", erp_id: "T302A", erp_bay: "BAY-3" }]);
    expect(r.missing).toEqual(["2B (T302B)"]);
  });
  it("links hollow-core lines in board order and keeps the zeros", () => {
    const lines = [mould({ id: "l2", board: "hollow_core", name: "Bay 1 line 2", bay: "Bay 1", sort_order: 1002 }), mould({ id: "l1", board: "hollow_core", name: "Bay 1 line 1", bay: "Bay 1", sort_order: 1001 })];
    expect(rangeLinks(lines, { kind: "lines", from: 1, to: 2, first: "BED-01" }, places).links).toEqual([{ id: "l1", erp_id: "BED-01", erp_bay: "BAY-1" }, { id: "l2", erp_id: "BED-02", erp_bay: "BAY-1" }]);
  });
  it("says what is wrong", () => {
    expect(rangeLinks(tables, { kind: "tables", from: 1, to: 2, first: "T301A" }, places).error).toMatch(/number/);
    expect(rangeLinks(tables, { kind: "tables", from: 3, to: 2, first: "T301" }, places).error).toMatch(/last/);
    expect(rangeLinks(tables, { kind: "tables", from: 50, to: 60, first: "T301" }, places).error).toMatch(/range/);
  });
  it("names a D365 table that two moulds claim", () => {
    expect(sharedTables([mould({ erp_id: "T1" }), mould({ erp_id: "T1" }), mould({ erp_id: "T2" }), mould({})])).toEqual(["T1"]);
  });
});

describe("a production order and its place in the plan", () => {
  const order = (id: string, due_date: string | null = null, item_ref = "ZZ-W1") => ({ id, order_ref: id, item_ref, due_date });
  const piece = (entry_id: string, plan_date: string, table: string | null, over: Partial<PlacedPiece> = {}): PlacedPiece => ({ entry_id, item_ref: "zz-w1", plan_date, table, bay: "BAY-3", mould: table ?? "14A", order_ref: null, ...over });
  it("is sure when the piece names the order", () => {
    const r = placesOfOrders([order("P1"), order("P2")], [piece("a", "2026-12-22", "T301A", { order_ref: "P1" }), piece("b", "2026-12-23", "T302A")]);
    expect(tableOf(r.get("P1"))).toBe("T301A");
    expect(tableOf(r.get("P2"))).toBe("T302A");
    expect(ordersOfEntry(r, "a")).toEqual([{ orderId: "P1", sure: true }]);
  });
  it("is sure for the only order of an item with one place", () => {
    expect(tableOf(placesOfOrders([order("P1")], [piece("a", "2026-12-22", "T301A"), piece("b", "2026-12-22", "T301A")]).get("P1"))).toBe("T301A");
  });
  it("tells orders apart by their day", () => {
    const r = placesOfOrders([order("P1", "2026-12-22"), order("P2", "2026-12-23")], [piece("a", "2026-12-22", "T301A"), piece("b", "2026-12-23", "T302A")]);
    expect([tableOf(r.get("P1")), tableOf(r.get("P2"))]).toEqual(["T301A", "T302A"]);
  });
  it("shows every place and no table when more than one can be meant", () => {
    const r = placesOfOrders([order("P1"), order("P2")], [piece("a", "2026-12-22", "T301A"), piece("b", "2026-12-23", "T302A")]);
    expect(tableOf(r.get("P1"))).toBeNull();
    expect(r.get("P1")?.places.map((p) => p.table)).toEqual(["T301A", "T302A"]);
  });
  it("does not give a piece to a second order, and has no answer for an item without a plan", () => {
    const r = placesOfOrders([order("P1"), order("P9", null, "OTHER")], [piece("a", "2026-12-22", "T301A", { order_ref: "P7" })]);
    expect(r.size).toBe(0);
  });
});

describe("plantFromErp", () => {
  const places = { tables: [{ id: "T413C", name: "T413C" }, { id: "T301A", name: "T301A" }, { id: "T301B", name: "T301B" }, { id: "BED-01", name: "Bed 1" }, { id: "P201", name: "Press" }],
    bays: [{ id: "BAY-1", name: "Bay 1" }, { id: "BAY-3", name: "Bay 3" }, { id: "BAY-4", name: "Bay 4" }] };
  const mould = (p: Partial<PlanMould>): PlanMould => ({ id: "x", name: "Table 1 mould A", kind: "Casting table", accepts: [], capacity_hours: 8, erp_id: null, sort_order: 0, active: true,
    board: "precast", table_no: 1, slot: "A", bay: null, casts_per_day: 1, length_m: null, down_from: null, down_to: null, down_note: null, ...p } as PlanMould);

  it("names every D365 table and bed as D365 does, with its bay, and skips other resources", () => {
    const r = plantFromErp(places, []);
    expect(r.rows.map((x) => [x.name, x.board, x.table_no, x.slot, x.erp_bay])).toEqual([
      ["T301A", "precast", 301, "A", "BAY-3"], ["T301B", "precast", 301, "B", "BAY-3"], ["T413C", "precast", 413, "C", "BAY-4"], ["BED-01", "hollow_core", null, null, "BAY-1"]]);
  });
  it("keeps a mould already linked to the place, and switches off sample tables and lines only", () => {
    const linked = mould({ id: "a", erp_id: "T301A" }), sample = mould({ id: "b", table_no: 2 }), line = mould({ id: "c", board: "hollow_core", table_no: null, slot: null, name: "Bay 1 line 1" }),
      other = mould({ id: "d", table_no: null, slot: null, name: "Column mould" });
    const r = plantFromErp(places, [linked, sample, line, other]);
    expect(r.rows.find((x) => x.erp_id === "T301A")?.id).toBe("a");
    expect(r.off.sort()).toEqual(["b", "c"]);
  });
  it("labels a D365-named mould by its D365 name and a sample table by its number", () => {
    expect(mouldLabel(mould({ name: "T301A", table_no: 301, slot: "A" }))).toBe("T301A");
    expect(mouldLabel(mould({}))).toBe("1A");
  });
});

describe("tableLabel", () => {
  it("says T301 for a table whose moulds carry D365 names, the plain number otherwise", () => {
    expect(tableLabel(301, [{ name: "T301A", table_no: 301 }, { name: "T301B", table_no: 301 }])).toBe("T301");
    expect(tableLabel(14, [{ name: "Table 14 mould A", table_no: 14 }])).toBe("14");
    expect(tableLabel(30, [{ name: "T301A", table_no: 30 }])).toBe("30");
  });
});
