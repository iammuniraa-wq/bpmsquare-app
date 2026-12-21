import { describe, expect, it } from "vitest";
import { addDays, boardOf, cleanOpenings, elementLock, firstWeekday, freePieceNumbers, freeSlot, hoursOfRoute, isDown, isIsoDay, isoWeek, lineState, mergeShape, mouldLabel, mouldTakes, moveProblem, placementProblem, resolvePlanSettings, shapeOfAttrs, steelOfAttrs, weekDays, weekStartOf, type OnBoard, type PlaceInput } from "./rules";
import { item, mould } from "./testkit";

const DAY = "2026-12-22", TODAY = "2026-12-21";
const settings = { workingDays: [6, 0, 1, 2, 3, 4], closedDays: ["2026-12-24"] };
const on = (p: Partial<OnBoard> = {}): OnBoard => ({ id: "e1", mould_id: "m1", plan_date: DAY, slot_no: 1, length_m: null, thickness_mm: null, strands: null, ...p });
const check = (p: Partial<PlaceInput> = {}) => placementProblem({ element: item(), mould: mould(), day: DAY, today: TODAY, settings, entries: [], ...p });
const line = (p = {}) => mould({ id: "l1", name: "Line 1", board: "hollow_core", length_m: 125, table_no: null, slot: null, ...p });
const slab = (len = 6000, t = 200, s: number | null = 7, p = {}) => item({ sku: "HC-1", board: "hollow_core", shape: { width_mm: len, height_mm: 1200, thickness_mm: t, strands: s, openings: null }, ...p });
const cast = (len: number, t = 200, s: number | null = 7, id = "x") => on({ id, mould_id: "l1", slot_no: null, length_m: len, thickness_mm: t, strands: s });

describe("which mould takes which element", () => {
  it("a type list is kept, ignoring case; an empty list takes anything", () => {
    expect(mouldTakes({ accepts: ["IPL", "SPL"] }, "spl")).toBe(true);
    expect(mouldTakes({ accepts: ["IPL"] }, null)).toBe(false);
    expect(mouldTakes({ accepts: [] }, null)).toBe(true);
    expect(check({ mould: mould({ accepts: ["PP"] }) })).toBe("14A takes PP; IPL-1 is IPL");
  });
  it("a slab needs a line and a panel needs a mould", () => {
    expect(check({ mould: line() })).toBe("IPL-1 is not hollow core and needs a mould");
    expect(check({ element: slab() })).toBe("HC-1 is hollow core and needs a line");
  });
  it("knows hollow core by what a person said, the type code or the words of the type", () => {
    expect(boardOf("precast", "HC", null, ["HC"])).toBe("precast");
    expect(boardOf(null, "hc", null, ["HC"])).toBe("hollow_core");
    expect(boardOf(null, "S1", "Hollow core slab", [])).toBe("hollow_core");
    expect(boardOf(null, "IPL", "Insulated panel", ["HC"])).toBe("precast");
  });
  it("a mould of a table is called by its table and slot", () => { expect(mouldLabel(mould())).toBe("14A"); expect(mouldLabel(line())).toBe("Line 1"); });
});

describe("one casting per mould per day", () => {
  it("fits on a free day and is refused on a taken one, whatever the hours", () => {
    expect(check()).toBeNull();
    expect(check({ entries: [on()] })).toBe("That place is taken: one casting per mould per day");
    expect(check({ entries: [on({ mould_id: "m2" }), on({ id: "e2", plan_date: "2026-12-23" })] })).toBeNull();
  });
  it("a mould with two castings a day gives the lowest free one", () => {
    const m = mould({ casts_per_day: 2 });
    expect(freeSlot(m, DAY, [on({ slot_no: 2 })])).toBe(1);
    expect(check({ mould: m, entries: [on(), on({ id: "e2", slot_no: 2 })] })).toBe("14A already has its 2 castings on 2026-12-22");
  });
  it("a piece that moves does not stand in its own way", () => { expect(check({ entries: [on()], movingId: "e1", element: item({ remaining: 0 }) })).toBeNull(); });
});

describe("the day", () => {
  it("refuses a past day, today, a rest day and a closed day", () => {
    expect(check({ day: TODAY })).toMatch(/has passed or is running/);
    expect(check({ day: "2026-12-25" })).toBe("The plant does not work on 2026-12-25");
    expect(check({ day: "2026-12-24" })).toBe("The plant does not work on 2026-12-24");
  });
  it("a mould that is down takes nothing on those days only", () => {
    const m = mould({ down_from: "2026-12-22", down_to: "2026-12-22" });
    expect(check({ mould: m })).toBe("14A is down on 2026-12-22");
    expect(check({ mould: m, day: "2026-12-23" })).toBeNull();
    expect(isDown({ down_from: "2026-12-22", down_to: null }, "2027-03-01")).toBe(true);
    expect(isDown({ down_from: null, down_to: null }, DAY)).toBe(false);
  });
  it("a switched-off mould takes nothing", () => { expect(check({ mould: mould({ active: false }) })).toBe("14A is switched off"); });
});

describe("a hollow-core line", () => {
  it("takes slabs up to its length and not a centimetre more", () => {
    expect(check({ mould: line(), element: slab(5000), entries: [cast(120)] })).toBeNull();
    expect(check({ mould: line(), element: slab(5010), entries: [cast(120)] })).toBe("This line is full: 125 m is the limit");
    expect(lineState(line(), DAY, [cast(70.5), cast(20, 200, 7, "y")])).toMatchObject({ used: 90.5, left: 34.5, count: 2, thickness_mm: 200, strands: 7 });
  });
  it("holds one thickness and one strand pattern", () => {
    expect(check({ mould: line(), element: slab(6000, 150), entries: [cast(10)] })).toBe("This line is 200 mm with 7 strands. HC-1 is 150 mm with 7 strands.");
    expect(check({ mould: line(), element: slab(6000, 200, 9), entries: [cast(10)] })).toMatch(/9 strands/);
    expect(check({ mould: line(), element: slab(6000, 200, null), entries: [cast(10)] })).toMatch(/no strand pattern/);
  });
  it("needs the length and the thickness of the slab", () => {
    expect(check({ mould: line(), element: slab(6000, 200, 7, { shape: { width_mm: null, height_mm: null, thickness_mm: 200, strands: 7, openings: null } }) })).toBe("HC-1 needs its length and thickness first");
  });
});

describe("the drawing behind an element", () => {
  it("a locked element cannot be placed", () => { expect(check({ element: item({ lock: "Drawing not approved" }) })).toBe("IPL-1 waits for an approved drawing"); });
  it("blocks while an approval is pending or rejected, and only then", () => {
    expect(elementLock({ revisionStatus: "released", approval: "pending" })?.lock).toBe("Drawing not approved");
    expect(elementLock({ revisionStatus: "released", approval: "rejected" })?.lock).toBe("Drawing not approved");
    expect(elementLock({ revisionStatus: "released", approval: "approved" })).toBeNull();
    expect(elementLock({ revisionStatus: "released", approval: null })).toBeNull();
  });
  it("blocks a revision that is no longer the released one", () => {
    expect(elementLock({ revisionStatus: "superseded", approval: "approved" })?.lock).toBe("Drawing not released");
    expect(elementLock({ revisionStatus: null, approval: null })?.lock).toBe("Drawing not released");
    expect(elementLock({ revisionStatus: "draft", approval: null })?.why).toContain("still a draft");
    expect(elementLock({ revisionStatus: "in_review", approval: null })?.why).toContain("still in review");
    expect(elementLock({ revisionStatus: "superseded", approval: null })?.why).toContain("no longer the released one");
  });
});

describe("pieces", () => {
  it("cannot plan more pieces than are left", () => { expect(check({ element: item({ remaining: 0 }) })).toBe("All pieces of IPL-1 are planned"); });
  it("gives the lowest free piece numbers", () => {
    expect(freePieceNumbers(5, [1, 3], 2)).toEqual([2, 4]);
    expect(freePieceNumbers(3, [1, 2, 3], 1)).toEqual([]);
  });
  it("a cast piece never moves, a released one does", () => {
    expect(moveProblem({ status: "cast", sku: "W-1" })).toBe("W-1 is cast and cannot move");
    expect(moveProblem({ status: "released", sku: "W-1" })).toBeNull();
  });
});

describe("what a piece looks like", () => {
  it("reads the schedule columns, metres or millimetres", () => {
    expect(shapeOfAttrs({ "HEIGHT (m)": 3.46, "WIDTH (m)": 5.2, "THICK (m)": 0.25 }, null, "precast")).toMatchObject({ width_mm: 5200, height_mm: 3460, thickness_mm: 250 });
    expect(shapeOfAttrs({ "Height (mm)": "3460", "THICKNESS (cm)": 20 }, 4.1, "precast")).toMatchObject({ width_mm: 4100, height_mm: 3460, thickness_mm: 200 });
    expect(shapeOfAttrs({ "WIDTH (m)": 1.2, "THICK (m)": 0.2 }, 6.4, "hollow_core")).toMatchObject({ width_mm: 6400, height_mm: 1200, thickness_mm: 200 });
    expect(shapeOfAttrs({}, null, "precast")).toEqual({ width_mm: null, height_mm: null, thickness_mm: null, openings: null, strands: null });
  });
  it("what a person typed wins over the drawing, field by field", () => {
    const m = mergeShape(shapeOfAttrs({ "HEIGHT (m)": 3, "WIDTH (m)": 5 }, null, "precast"), { height_mm: 3200, openings: [] }, { height_mm: "user", openings: "ai" });
    expect(m.shape).toMatchObject({ height_mm: 3200, width_mm: 5000, openings: [] });
    expect(m.sources).toEqual({ height_mm: "user", width_mm: "drawing", openings: "ai" });
  });
  it("keeps openings inside the panel and refuses the rest", () => {
    const size = { width_mm: 5000, height_mm: 3000 };
    expect(cleanOpenings([{ x: 100.4, y: 0, w: 900, h: 2100 }], size)).toEqual([{ x: 100, y: 0, w: 900, h: 2100 }]);
    expect(cleanOpenings([{ x: 4500, y: 0, w: 900, h: 2100 }], size)).toBeNull();
    expect(cleanOpenings([{ x: -1, y: 0, w: 900, h: 2100 }], size)).toBeNull();
    expect(cleanOpenings("door", size)).toBeNull();
    expect(cleanOpenings([], size)).toEqual([]);
  });
});

describe("the settings of the workspace", () => {
  it("what is saved wins over the extension, and an empty week is never kept", () => {
    const d = { workingDays: [6, 0, 1, 2, 3, 4], hollowCoreTypes: ["HC"] };
    expect(resolvePlanSettings(null, d)).toEqual({ workingDays: [6, 0, 1, 2, 3, 4], closedDays: [], hollowCoreTypes: ["HC"] });
    expect(resolvePlanSettings({ workingDays: [], closedDays: ["2026-12-24", "no"], hollowCoreTypes: [" hcs "] }, d)).toEqual({ workingDays: [6, 0, 1, 2, 3, 4], closedDays: ["2026-12-24"], hollowCoreTypes: ["HCS"] });
    expect(resolvePlanSettings(undefined, null).workingDays).toEqual([1, 2, 3, 4, 5]);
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
  it("the week begins on the first working day after the rest", () => {
    expect(firstWeekday([6, 0, 1, 2, 3, 4])).toBe(6);
    expect(firstWeekday([0, 1, 2, 3, 4])).toBe(0);
    expect(firstWeekday([1, 2, 3, 4, 5])).toBe(1);
    expect(weekStartOf("2026-12-21", 6)).toBe("2026-12-19");
    expect(weekStartOf("2026-12-19", 6)).toBe("2026-12-19");
    expect(weekDays("2026-12-19", [6, 0, 1, 2, 3, 4])).toEqual(["2026-12-19", "2026-12-20", "2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24"]);
  });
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
