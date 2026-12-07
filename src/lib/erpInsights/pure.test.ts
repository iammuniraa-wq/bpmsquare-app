import { describe, expect, it } from "vitest";
import {
  DEFAULT_FINISHED_STATUSES, dateOnly, finishedCutoff, formatDone, formatProgress, insightsSettings, isLate, keepProductionOrder, mapProductionOrder, mapRequirement,
  parseWatermark, scopeHash, planRequests, projectOfItem, sinceFilter, sortStatuses, statusIn,
} from "./pure";

const POMAP = { order_ref: "ProductionOrderNumber", item_ref: "ItemNumber", status: "ProductionStatus", qty: "ScheduledQuantity", due_date: "ScheduledEndDate" };

describe("status", () => {
  it("matches F&O wording without case or punctuation", () => {
    expect(statusIn("ended", DEFAULT_FINISHED_STATUSES)).toBe(true);
    expect(statusIn("Reported as finished", DEFAULT_FINISHED_STATUSES)).toBe(true);
    expect(statusIn("StartedUp", DEFAULT_FINISHED_STATUSES)).toBe(false);
    expect(statusIn(null, DEFAULT_FINISHED_STATUSES)).toBe(false);
  });
  it("is late only when open and past its date; no date is never late", () => {
    const f = DEFAULT_FINISHED_STATUSES;
    expect(isLate({ status: "Scheduled", due_date: "2026-12-01" }, f, "2026-12-07")).toBe(true);
    expect(isLate({ status: "Ended", due_date: "2026-12-01" }, f, "2026-12-07")).toBe(false);
    expect(isLate({ status: "Scheduled", due_date: null }, f, "2026-12-07")).toBe(false);
    expect(isLate({ status: "Scheduled", due_date: "2026-12-07" }, f, "2026-12-07")).toBe(false);
  });
  it("orders statuses the way F&O walks them", () => {
    expect(sortStatuses(["Ended", "Zebra", "Created", "StartedUp"])).toEqual(["Created", "StartedUp", "Ended", "Zebra"]);
  });
});

describe("mapping a row", () => {
  it("maps a production order by the field map and drops the 1900 date", () => {
    const o = mapProductionOrder({ ProductionOrderNumber: " PO-1 ", ItemNumber: "P26/29-A", ProductionStatus: "Scheduled", ScheduledQuantity: "4", ScheduledEndDate: "2026-12-20T00:00:00Z" }, POMAP);
    expect(o).toMatchObject({ external_id: "PO-1", item_ref: "P26/29-A", status: "Scheduled", qty: 4, due_date: "2026-12-20", project_ref: null });
    expect(dateOnly("1900-01-01T12:00:00Z")).toBeNull();
    expect(mapProductionOrder({ ItemNumber: "x" }, POMAP)).toBeNull();
  });
  it("keys a requirement by project, item and line", () => {
    const m = { project_ref: "ProjectId", item_ref: "ItemId", line_ref: "ReferenceId", qty: "QuantityOrdered" };
    expect(mapRequirement({ ProjectId: "P1", ItemId: "I1", ReferenceId: "7", QuantityOrdered: 2 }, m)?.external_id).toBe("P1|I1|7");
    expect(mapRequirement({ ProjectId: "P1", ItemId: "I1" }, m)?.external_id).toBe("P1|I1|");
    expect(mapRequirement({ ItemId: "I1" }, m)).toBeNull();
  });
});

describe("project of an item", () => {
  it("takes the longest project id the item starts with", () => {
    expect(projectOfItem("P24/05-X1", ["P24/0", "P24/05"], "-")).toBe("P24/05");
    expect(projectOfItem("P24/055-X1", ["P24/05"], "-")).toBeNull();
    expect(projectOfItem(null, ["P24/05"], "-")).toBeNull();
  });
});

describe("planning the requests", () => {
  const ec = { field_map: { project_ref: "ProjectId", item_ref: "ItemId" }, filter: undefined };
  it("groups projects and quotes them", () => {
    const p = planRequests({ key: "item_requirements", ec, projectIds: ["A1", "B2", "C3", "D4", "E5", "F6"], separator: "-", openFilter: null });
    expect(p.requests).toHaveLength(2);
    expect(p.requests[0].filter).toContain("ProjectId eq 'B2'");
  });
  it("drops an id that is not a plain identifier, so nothing odd reaches a filter", () => {
    const p = planRequests({ key: "item_requirements", ec, projectIds: ["A1') or (1 eq 1"], separator: "-", openFilter: null });
    expect(p.requests).toHaveLength(0);
  });
  it("falls back to the item prefix for orders when no project field is mapped", () => {
    const p = planRequests({ key: "production_orders", ec: { field_map: { item_ref: "ItemNumber" } }, projectIds: ["P26/29"], separator: "-", openFilter: null });
    expect(p.requests[0].filter).toBe("(ItemNumber eq 'P26/29-*')");
  });
  it("adds the open-order request only when the workspace gave a filter, and asks for a mapping when there is nothing to tell a project by", () => {
    const withOpen = planRequests({ key: "production_orders", ec: { field_map: { item_ref: "ItemNumber" } }, projectIds: ["P1"], separator: "-", openFilter: "Status ne 'Ended'" });
    expect(withOpen.requests.map((r) => r.label)).toEqual(["P1", "open orders"]);
    expect(planRequests({ key: "production_orders", ec: { field_map: {} }, projectIds: ["P1"], separator: "-", openFilter: null }).problem).toMatch(/Map the project field/);
    expect(planRequests({ key: "item_requirements", ec: { field_map: {} }, projectIds: ["P1"], separator: "-", openFilter: null }).problem).toMatch(/project_ref/);
  });
  it("refuses a field name that is not an identifier", () => {
    expect(planRequests({ key: "item_requirements", ec: { field_map: { project_ref: "x) or (1 eq 1" } }, projectIds: ["P1"], separator: "-", openFilter: null }).problem).toMatch(/plain field/);
  });
});

describe("the keep rule (copy only live data)", () => {
  const a = { finished: DEFAULT_FINISHED_STATUSES, liveProjectRefs: new Set(["LIVE"]), cutoff: "2025-12-07" };
  const o = (over: Partial<Parameters<typeof keepProductionOrder>[0]>) => ({ external_id: "1", order_ref: "1", project_ref: null, item_ref: null, item_name: null, status: "Ended", qty: null, qty_remaining: null, due_date: null, started_at: null, ...over });
  it("keeps open orders, live-project orders and recent finished ones; drops old finished ones", () => {
    expect(keepProductionOrder(o({ status: "Scheduled", due_date: "2020-01-01" }), a)).toBe(true);
    expect(keepProductionOrder(o({ project_ref: "LIVE", due_date: "2020-01-01" }), a)).toBe(true);
    expect(keepProductionOrder(o({ project_ref: "OLD", due_date: "2026-06-01" }), a)).toBe(true);
    expect(keepProductionOrder(o({ project_ref: "OLD", due_date: "2024-06-01" }), a)).toBe(false);
  });
  it("computes the cutoff in months", () => {
    expect(finishedCutoff(new Date("2026-12-07T10:00:00Z"), 12)).toBe("2025-12-07");
  });
});

describe("settings and watermark", () => {
  it("clamps the configurable cap and months", () => {
    expect(insightsSettings({ insights: { max_rows: 10, finished_months: 999 } })).toMatchObject({ max_rows: 1000, finished_months: 120 });
    expect(insightsSettings({}).max_rows).toBe(50_000);
  });
  it("round-trips progress and done marks", () => {
    const w = formatProgress({ since: null, passStart: "2026-12-07T01:00:00.000Z", req: 3, last: "PO|9" });
    expect(parseWatermark(w)).toEqual({ kind: "progress", progress: { since: null, passStart: "2026-12-07T01:00:00.000Z", req: 3, last: "PO|9" } });
    expect(parseWatermark(formatDone("2026-12-07T01:00:00.000Z"))).toEqual({ kind: "done", at: "2026-12-07T01:00:00.000Z" });
    expect(parseWatermark("garbage")).toEqual({ kind: "none" });
    const q = formatProgress({ since: null, passStart: "2026-12-07T01:00:00.000Z", req: 2, last: "A|B", scope: "abc" });
    expect(parseWatermark(q)).toEqual({ kind: "progress", progress: { since: null, passStart: "2026-12-07T01:00:00.000Z", req: 2, last: "A|B", scope: "abc" } });
    expect(parseWatermark(formatDone("2026-12-07T01:00:00.000Z", "abc"))).toEqual({ kind: "done", at: "2026-12-07T01:00:00.000Z", scope: "abc" });
    expect(scopeHash(["B", "A"])).toBe(scopeHash(["A", "B", "A"]));
    expect(scopeHash(["A"])).not.toBe(scopeHash(["A", "B"]));
  });
  it("builds the since filter only from a plain field and an ISO time", () => {
    expect(sinceFilter("ModifiedDateTime", "2026-12-07T01:00:00Z")).toBe("ModifiedDateTime ge 2026-12-07T01:00:00Z");
    expect(sinceFilter("x y", "2026-12-07T01:00:00Z")).toBeNull();
    expect(sinceFilter("ModifiedDateTime", "tomorrow")).toBeNull();
  });
});
