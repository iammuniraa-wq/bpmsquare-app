import { describe, expect, it } from "vitest";
import { addDays, elementLock, freePieceNumbers, hoursOfRoute, isIsoDay, isoWeek, moveProblem, mouldTakes, placementProblem, steelOfAttrs, usedHours, weekDays, weekStartOf } from "./rules";
import type { PlanMould } from "./types";

const mould = (p: Partial<PlanMould> = {}): PlanMould => ({ id: "m1", name: "Tilt table 1", kind: "Tilt table", accepts: ["IPL"], capacity_hours: 8, erp_id: null, sort_order: 0, active: true, ...p });
const element = (p: Record<string, unknown> = {}) => ({ sku: "W-1012", type_code: "IPL" as string | null, lock: null as string | null, remaining: 4, hours: 6, ...p });
const on = (day: string, hours: number, id = "e1", mouldId = "m1") => ({ id, mould_id: mouldId, plan_date: day, hours });
const DAY = "2026-12-21";

describe("which mould takes which element", () => {
  it("a mould with a type list takes only those types, ignoring case", () => {
    expect(mouldTakes(mould({ accepts: ["IPL", "SPL"] }), "spl")).toBe(true);
    expect(mouldTakes(mould({ accepts: ["IPL"] }), "PP")).toBe(false);
    expect(mouldTakes(mould({ accepts: ["IPL"] }), null)).toBe(false);
  });
  it("a mould with an empty list takes anything, typed or not", () => {
    expect(mouldTakes(mould({ accepts: [] }), "PP")).toBe(true);
    expect(mouldTakes(mould({ accepts: [] }), null)).toBe(true);
  });
  it("names the mould and the type when the type does not fit", () => {
    expect(placementProblem({ element: element({ type_code: "PP" }), mould: mould(), day: DAY, entries: [], count: 1 })).toBe("Tilt table 1 takes IPL; W-1012 is PP");
  });
});

describe("the capacity of a day", () => {
  it("fits while the hours are there", () => {
    expect(placementProblem({ element: element({ hours: 4 }), mould: mould(), day: DAY, entries: [on(DAY, 4)], count: 1 })).toBeNull();
  });
  it("says how many hours are left and how many it needs", () => {
    expect(placementProblem({ element: element(), mould: mould(), day: DAY, entries: [on(DAY, 4)], count: 1 })).toBe("Tilt table 1 has 4 h left on 2026-12-21; W-1012 needs 6 h");
  });
  it("says full when nothing is left", () => {
    expect(placementProblem({ element: element({ hours: 1 }), mould: mould(), day: DAY, entries: [on(DAY, 8)], count: 1 })).toBe("Tilt table 1 is full on 2026-12-21");
  });
  it("counts the hours of several pieces together", () => {
    const hc = mould({ accepts: [], capacity_hours: 16 });
    expect(placementProblem({ element: element({ hours: 4, remaining: 9 }), mould: hc, day: DAY, entries: [], count: 4 })).toBeNull();
    expect(placementProblem({ element: element({ hours: 4, remaining: 9 }), mould: hc, day: DAY, entries: [], count: 5 })).toMatch(/need 20 h/);
  });
  it("counts only that mould and that day", () => {
    const entries = [on(DAY, 8, "a", "other"), on("2026-12-22", 8, "b")];
    expect(usedHours(entries, "m1", DAY)).toBe(0);
    expect(placementProblem({ element: element(), mould: mould(), day: DAY, entries, count: 1 })).toBeNull();
  });
  it("a piece that moves does not count against itself", () => {
    const here = { id: "e1", mould_id: "m1", plan_date: DAY };
    expect(placementProblem({ element: element({ hours: 8 }), mould: mould(), day: DAY, entries: [on(DAY, 8)], count: 1, moving: here })).toBeNull();
  });
  it("a switched-off mould takes nothing", () => {
    expect(placementProblem({ element: element(), mould: mould({ active: false }), day: DAY, entries: [], count: 1 })).toBe("Tilt table 1 is switched off");
  });
});

describe("the drawing behind an element", () => {
  it("a locked element cannot be placed, whatever the mould", () => {
    expect(placementProblem({ element: element({ lock: "Drawing not approved" }), mould: mould(), day: DAY, entries: [], count: 1 })).toBe("W-1012 waits for an approved drawing");
  });
  it("blocks while an approval is pending or rejected, and only then", () => {
    expect(elementLock({ revisionStatus: "released", approval: "pending" })?.lock).toBe("Drawing not approved");
    expect(elementLock({ revisionStatus: "released", approval: "rejected" })?.lock).toBe("Drawing not approved");
    expect(elementLock({ revisionStatus: "released", approval: "approved" })).toBeNull();
    expect(elementLock({ revisionStatus: "released", approval: null })).toBeNull();
  });
  it("blocks a revision that is no longer the released one", () => {
    expect(elementLock({ revisionStatus: "superseded", approval: "approved" })?.lock).toBe("Drawing not released");
    expect(elementLock({ revisionStatus: null, approval: null })?.lock).toBe("Drawing not released");
  });
});

describe("pieces", () => {
  it("cannot plan more pieces than are left", () => {
    expect(placementProblem({ element: element({ remaining: 1 }), mould: mould(), day: DAY, entries: [], count: 2 })).toBe("Only 1 piece of W-1012 left to plan");
    expect(placementProblem({ element: element({ remaining: 0 }), mould: mould(), day: DAY, entries: [], count: 1 })).toBe("All pieces of W-1012 are planned");
  });
  it("gives the lowest free piece numbers", () => {
    expect(freePieceNumbers(5, [1, 3], 2)).toEqual([2, 4]);
    expect(freePieceNumbers(3, [1, 2, 3], 1)).toEqual([]);
  });
  it("a cast piece never moves, a released one does", () => {
    expect(moveProblem({ status: "cast", sku: "W-1" })).toBe("W-1 is cast and cannot move");
    expect(moveProblem({ status: "released", sku: "W-1" })).toBeNull();
  });
});

describe("figures read from the item", () => {
  it("hours of a piece are the route's hours; none means unknown", () => {
    expect(hoursOfRoute([{ name: "PC Form", hours: 4.5 }, { name: "Finish", hours: 1.5 }])).toBe(6);
    expect(hoursOfRoute([])).toBeNull();
    expect(hoursOfRoute(null)).toBeNull();
  });
  it("steel is the reinforcement kilograms and the strand tonnes of the schedule", () => {
    expect(steelOfAttrs({ "θ10 mm x 12 m (Kgs)": 400, "θ12 mm x 12 m (Kgs)": 100, "θ12.7 mm STRAND (TONS)": 0.25, "HEIGHT (m)": 3 })).toBe(0.75);
    expect(steelOfAttrs({ "HEIGHT (m)": 3 })).toBeNull();
    expect(steelOfAttrs(undefined)).toBeNull();
  });
});

describe("days and weeks", () => {
  it("a week starts on Sunday and a working set picks its days", () => {
    expect(weekStartOf("2026-12-23")).toBe("2026-12-20");
    expect(weekDays("2026-12-20", [0, 1, 2, 3, 4])).toEqual(["2026-12-20", "2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24"]);
    expect(weekDays("2026-12-20", [1, 2, 3, 4, 5])[0]).toBe("2026-12-21");
    expect(weekDays("2026-12-20", [])).toHaveLength(7);
  });
  it("adds days across a month and checks real dates", () => {
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
    expect(isIsoDay("2026-02-30")).toBe(false);
    expect(isIsoDay("2026-12-20")).toBe(true);
  });
  it("numbers the ISO week", () => {
    expect(isoWeek("2026-12-21")).toBe(52);
    expect(isoWeek("2027-01-04")).toBe(1);
  });
});
