import { describe, expect, it } from "vitest";
import { applyUi, inFilters, initialUi, urlFor, weekIndex } from "./planUi";
import { stayMs } from "./planVoice";
import { firstFree, pickProblem, withPiece } from "./planPlace";
import { cellOf, wallRows } from "./wallModel";
import { entry, item, mould } from "@/lib/productionPlan/testkit";
import type { PlanBoard } from "@/lib/productionPlan/types";

const weeks = [["2026-12-19", "2026-12-20", "2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24"], ["2026-12-26", "2026-12-27", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31"], ["2027-01-02", "2027-01-03"]];
const board = (p: Partial<PlanBoard> = {}): PlanBoard => ({
  pending: false, moulds: [mould()], entries: [], items: [item()], projects: [{ id: "p1", name: "Block B2", ref: null }], needs: [],
  settings: { workingDays: [6, 0, 1, 2, 3, 4], closedDays: [], hollowCoreTypes: [] }, today: "2026-12-21", weekStart: "2026-12-19", weeks, canEdit: true, isAdmin: true, ordersWired: false, aiReady: false, ...p,
});
const q = (o: Record<string, string>) => ({ get: (k: string) => o[k] ?? null });

describe("the address of the screen", () => {
  it("starts on the Plan view, precast, this week, today", () => {
    const ui = initialUi(board(), q({}), null);
    expect(ui).toMatchObject({ view: "plan", board: "precast", week: 0, day: "2026-12-21", projectId: null, castingDays: 10, names: false, drawer: null });
  });
  it("reads view, board, week and project, and ignores what it does not know", () => {
    const ui = initialUi(board(), q({ view: "need", board: "hollow_core", week: "2026-12-29", project: "p1" }), null);
    expect(ui).toMatchObject({ view: "need", board: "hollow_core", week: 1, projectId: "p1", day: "2026-12-26" });
    expect(initialUi(board(), q({ view: "nope", project: "zzz" }), null)).toMatchObject({ view: "plan", projectId: null });
    expect(weekIndex("7", weeks)).toBe(0);
  });
  it("writes only what differs, so a plain link stays clean", () => {
    expect(urlFor({ view: "plan", board: "precast", week: 0, projectId: null }, weeks, "2026-12-21", "")).toBe("");
    expect(urlFor({ view: "group", board: "hollow_core", week: 1, projectId: "p1" }, weeks, "2026-12-21", "?x=1")).toBe("?x=1&view=group&board=hollow_core&week=2026-12-26&project=p1");
  });
});

describe("keeping the state consistent", () => {
  const data = board();
  it("the hollow-core board opens on a day that can be planned", () => {
    expect(applyUi(initialUi(data, q({}), null), { board: "hollow_core" }, data)).toMatchObject({ week: 0, day: "2026-12-22" });
    expect(initialUi(data, q({ board: "hollow_core" }), null).day).toBe("2026-12-22");
    const thu = board({ today: "2026-12-24" });
    expect(applyUi(initialUi(thu, q({}), null), { board: "hollow_core" }, thu)).toMatchObject({ week: 1, day: "2026-12-26" });
    const on = applyUi(initialUi(data, q({}), null), { board: "hollow_core" }, data);
    expect(applyUi(on, { day: "2026-12-21" }, data).day).toBe("2026-12-21");
  });
  it("a message stays long enough to read, and an error longer", () => {
    expect(stayMs("Undone.", 0, false)).toBe(6000);
    expect(stayMs("Undone.", 0, true)).toBe(14000);
    expect(stayMs("x".repeat(300), 1, false)).toBe(23500);
  });
  it("a new week brings a day that is in it", () => {
    const ui = applyUi(initialUi(data, q({}), null), { week: 1 }, data);
    expect(ui.day).toBe("2026-12-26");
  });
  it("full screen folds the bar and leaving it unfolds", () => {
    const on = applyUi(initialUi(data, q({}), null), { full: true }, data);
    expect(on.folded).toBe(true);
    expect(applyUi(on, { full: false }, data).folded).toBe(false);
  });
  it("a new view clears what is held and the open drawer", () => {
    const ui = { ...initialUi(data, q({}), null), drawer: "todo" as const, pick: { kind: "item" as const, itemId: "i1" } };
    expect(applyUi(ui, { view: "dashboard" }, data)).toMatchObject({ drawer: null, pick: null });
  });
});

describe("the filters", () => {
  const data = board(), start = initialUi(data, q({ board: "hollow_core" }), null);
  const slab = item({ board: "hollow_core", shape: { width_mm: 6000, height_mm: 1200, thickness_mm: 200, openings: null, strands: 7 } });
  it("let a slab through only when project, thickness and strands all match", () => {
    expect(inFilters(slab, start)).toBe(true);
    expect(inFilters(slab, { ...start, strands: 7, thickness: 200, projectId: "p1" })).toBe(true);
    expect(inFilters(slab, { ...start, strands: 9 })).toBe(false);
    expect(inFilters(item(), { ...start, strands: 7 })).toBe(false);
  });
  it("the strand filter goes when the hollow-core board does, so no panel is hidden by it", () => {
    const on = applyUi(start, { strands: 7 }, data);
    expect(on.strands).toBe(7);
    expect(applyUi(on, { day: "2026-12-23" }, data).strands).toBe(7);
    expect(applyUi(on, { board: "precast" }, data).strands).toBeNull();
    expect(applyUi(on, { view: "dashboard" }, data).strands).toBeNull();
  });
});

describe("placing", () => {
  const d = board();
  const ctx = (extra: Partial<PlanBoard> = {}) => { const b = { ...d, ...extra }; return { data: b, itemById: new Map(b.items.map((i) => [i.id, i])), mouldById: new Map(b.moulds.map((m) => [m.id, m])), entryById: new Map(b.entries.map((e) => [e.id, e])), suggestionsAt: new Map() }; };
  it("accepts a free place on a later day and refuses a past day with words", () => {
    expect(pickProblem(ctx(), { kind: "item", itemId: "i1" }, "m1", "2026-12-22")).toBeNull();
    expect(pickProblem(ctx(), { kind: "item", itemId: "i1" }, "m1", "2026-12-21")).toMatch(/passed/);
  });
  it("refuses a taken place and moving a cast piece", () => {
    const e = entry({ plan_date: "2026-12-22" });
    expect(pickProblem(ctx({ entries: [e] }), { kind: "item", itemId: "i1" }, "m1", "2026-12-22")).toMatch(/taken/);
    expect(pickProblem(ctx({ entries: [{ ...e, status: "cast" }] }), { kind: "entry", entryId: "e1" }, "m1", "2026-12-23")).toMatch(/cast/);
  });
  it("counts pieces as they are planned", () => {
    const i = withPiece(item(), 2, "p");
    expect(i).toMatchObject({ states: ".p...", planned: 1, remaining: 4 });
    expect(firstFree(i)).toBe(1);
  });
});

describe("the wall", () => {
  it("makes a row per table with its moulds side by side, and a named row for a mould with no table", () => {
    const { rows, slots } = wallRows([mould({ id: "a", table_no: 2, slot: "B" }), mould({ id: "b", table_no: 2, slot: "A" }), mould({ id: "c", table_no: null, slot: null, name: "Tilt table", sort_order: 9 })]);
    expect(rows.map((r) => [r.label, r.moulds.map((m) => m.id)])).toEqual([["2", ["b", "a"]], ["Tilt table", ["c"]]]);
    expect(slots).toBe(2);
  });
  it("splits the castings of a mould that takes more than one a day", () => {
    const m = mould({ casts_per_day: 2 });
    const e = entry({ plan_date: "2026-12-22" }), i = item();
    const c = cellOf(m, "2026-12-22", { entries: new Map([["m1|2026-12-22", [e]]]), suggestions: new Map(), moving: new Set(), closed: new Set(), today: "2026-12-21", itemById: new Map([[i.id, i]]), visible: () => true, names: false }, true, 1, false);
    expect(c.segs.map((s) => s.tok)).toEqual(["plan", "free"]);
  });
  it("shows a closed day hatched and a down mould red", () => {
    const base = { entries: new Map(), suggestions: new Map(), moving: new Set<string>(), today: "2026-12-21", itemById: new Map(), visible: () => true, names: false };
    expect(cellOf(mould(), "2026-12-23", { ...base, closed: new Set(["2026-12-23"]) }, true, 1, false).segs[0].tok).toBe("closed");
    expect(cellOf(mould({ down_from: "2026-12-22" }), "2026-12-23", { ...base, closed: new Set() }, true, 1, false).segs[0].tok).toBe("down");
  });
});
