import { describe, expect, it } from "vitest";
import { applyResults, buildDrafts, releasable, takeBackProblem, tally, type ReleaseSource } from "./release";

const e = (id: string, p: Partial<ReleaseSource> = {}): ReleaseSource => ({ id, project_id: "p1", mould_id: "m1", plan_date: "2026-12-21", status: "planned", erp_state: null, sku: "W-1012", ...p });

describe("what a release takes", () => {
  it("takes every planned piece, earliest day first, and leaves cast and created ones alone", () => {
    const { take } = releasable([e("c", { plan_date: "2026-12-22" }), e("a"), e("done", { status: "released", erp_state: "created" }), e("cast", { status: "cast" })], new Set());
    expect(take.map((x) => x.id)).toEqual(["a", "c"]);
  });
  it("retries pieces D365 has not accepted", () => {
    const { take } = releasable([e("w", { status: "released", erp_state: "waiting" }), e("f", { status: "released", erp_state: "failed" })], new Set());
    expect(take.map((x) => x.id).sort()).toEqual(["f", "w"]);
  });
  it("leaves out a piece whose drawing is locked and names it", () => {
    const r = releasable([e("a"), e("b", { sku: "W-9" })], new Set(["W-9"]));
    expect(r.take.map((x) => x.id)).toEqual(["a"]);
    expect(r.left).toEqual([{ id: "b", sku: "W-9", why: "Drawing not approved" }]);
  });
  it("holds the whole release when the week gate says so", () => {
    const r = releasable([e("a")], new Set(), () => "The week is not approved");
    expect(r.take).toEqual([]);
    expect(r.held).toBe("The week is not approved");
  });
});

describe("taking a release back", () => {
  it("is possible until D365 has made the order", () => {
    expect(takeBackProblem({ status: "released", erp_state: "waiting" })).toBeNull();
    expect(takeBackProblem({ status: "released", erp_state: "failed" })).toBeNull();
    expect(takeBackProblem({ status: "released", erp_state: "created" })).toContain("order already");
    expect(takeBackProblem({ status: "planned", erp_state: null })).toBe("It is not released");
    expect(takeBackProblem({ status: "cast", erp_state: "waiting" })).toContain("cast");
  });
});

describe("the orders", () => {
  it("makes one order per piece with the project and mould ids of D365", () => {
    const take = [e("a"), e("b", { mould_id: "m2" })];
    const d = buildDrafts(take, new Map([["p1", "PRJ-12"]]), new Map([["m1", "TBL1"]]));
    expect(d).toHaveLength(2);
    expect(d[0]).toMatchObject({ entryId: "a", projectErpId: "PRJ-12", mouldErpId: "TBL1", qty: 1, date: "2026-12-21" });
    expect(d[1].mouldErpId).toBeNull();
  });
  it("a piece with no answer is released and waiting, never shown as made", () => {
    const drafts = buildDrafts([e("a")], new Map(), new Map());
    expect(applyResults(drafts, [])).toEqual([{ id: "a", status: "released", erp_state: "waiting", erp_order_ref: null, erp_error: null }]);
  });
  it("keeps the order reference D365 answered, and the reason it refused", () => {
    const drafts = buildDrafts([e("a"), e("b")], new Map(), new Map());
    const u = applyResults(drafts, [{ entryId: "a", ok: true, ref: "PRD-00411" }, { entryId: "b", ok: false, error: "Item not released" }]);
    expect(u[0]).toMatchObject({ erp_state: "created", erp_order_ref: "PRD-00411" });
    expect(u[1]).toMatchObject({ erp_state: "failed", erp_error: "Item not released", erp_order_ref: null });
    expect(tally(u)).toEqual({ created: 1, waiting: 0, failed: 1 });
  });
});
