import { describe, expect, it } from "vitest";
import { boardCounts, projectPlanSummary } from "./summary";
import { entry, item } from "./testkit";

describe("the header figures", () => {
  it("counts the week's pieces by state and the unplanned ones, locked apart", () => {
    const c = boardCounts([entry({ id: "a" }), entry({ id: "b", status: "released" }), entry({ id: "c", status: "cast" })], [item({ id: "x", remaining: 3 }), item({ id: "y", remaining: 2, lock: "Drawing not approved" })]);
    expect(c).toEqual({ planned: 1, released: 1, cast: 1, repair: 0, toPlan: 3, waiting: 2 });
  });
});

describe("a project's pieces", () => {
  const entries = [entry({ id: "a", status: "cast", plan_date: "2026-12-14" }), entry({ id: "b", status: "released" }), entry({ id: "c" }), entry({ id: "d", plan_date: "2026-12-29" })];
  const items = [item({ id: "x", remaining: 5 }), item({ id: "y", remaining: 2, lock: "Drawing not approved" })];

  it("puts each piece in exactly one state and groups the planned ones by week", () => {
    const s = projectPlanSummary(entries, items);
    expect(s).toMatchObject({ total: 11, cast: 1, released: 1, planned: 2, toPlan: 5, waiting: 2 });
    expect(s.cast + s.released + s.planned + s.repair + s.toPlan + s.waiting).toBe(s.total);
    expect(s.weeks.map((w) => w.weekStart)).toEqual(["2026-12-13", "2026-12-20", "2026-12-27"]);
    expect(s.weeks[1]).toMatchObject({ released: 1, planned: 1 });
  });

  it("counts weeks from the working week of the workspace: Saturday for a Saturday to Thursday plant", () => {
    const s = projectPlanSummary(entries, items, 6);
    expect(s.weeks.map((w) => w.weekStart)).toEqual(["2026-12-12", "2026-12-19", "2026-12-26"]);
    expect(s.weeks.map((w) => w.week)).toEqual([51, 52, 53]);
  });
});
