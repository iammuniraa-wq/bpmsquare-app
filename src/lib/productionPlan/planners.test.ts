import { describe, expect, it } from "vitest";
import { boardWeeks, dayCapacity, dayStat, fillLines, groupItems, mouldsNeeded, plannableDays, progressOf, rehomeMould, suggestPrecast, weekFirstDay } from "./planners";
import { placementProblem } from "./rules";
import { entry, item, mould } from "./testkit";
import type { PlanItem, PlanSettings } from "./types";

const TODAY = "2026-12-21";
const settings: PlanSettings = { workingDays: [6, 0, 1, 2, 3, 4], closedDays: [], hollowCoreTypes: ["HC"] };
const days = boardWeeks("2026-12-19", settings).flat();
const panel = (id: string, remaining: number, w = 5000, p: Partial<PlanItem> = {}) => item({ id, sku: id, remaining, pieces: remaining, states: ".".repeat(remaining), shape: { width_mm: w, height_mm: 3400, thickness_mm: 250, openings: [], strands: null }, ...p });
const moulds = (n: number) => Array.from({ length: n }, (_, i) => mould({ id: `m${i + 1}`, table_no: Math.floor(i / 2) + 1, slot: i % 2 ? "B" : "A" }));
const board = (p = {}) => ({ moulds: moulds(4), entries: [], today: TODAY, settings, ...p });
const slab = (id: string, n: number, len: number, t = 200, s = 7) => item({ id, sku: id, type_code: "HC", board: "hollow_core", remaining: n, pieces: n, states: ".".repeat(n), shape: { width_mm: len, height_mm: 1200, thickness_mm: t, strands: s, openings: null } });
const line = (id: string, p = {}) => mould({ id, name: id, board: "hollow_core", table_no: null, slot: null, length_m: 125, ...p });

describe("days", () => {
  it("shows three working weeks from Saturday and plans from tomorrow, closed days left out", () => {
    expect(weekFirstDay(settings)).toBe(6);
    expect(days).toHaveLength(18);
    expect(days[6]).toBe("2026-12-26");
    expect(plannableDays(days, TODAY, { ...settings, closedDays: ["2026-12-23"] }).slice(0, 3)).toEqual(["2026-12-22", "2026-12-24", "2026-12-26"]);
  });
});

describe("groups", () => {
  it("splits by type, thickness and openings, big pieces first, and counts the moulds", () => {
    const g = groupItems([panel("a", 4, 3000), panel("b", 8, 6000), panel("c", 3, 5000, { shape: { width_mm: 5000, height_mm: 3400, thickness_mm: 250, openings: [{ x: 500, y: 0, w: 900, h: 2100 }], strands: null } }), panel("d", 2, 5000, { lock: "Drawing not approved" })], 5);
    expect(g.map((x) => [x.label, x.pieces, x.moulds])).toEqual([["Insulated panel, 250 mm, plain", 12, 3], ["Insulated panel, 250 mm, with doors", 3, 1]]);
    expect(g[0].items.map((i) => i.id)).toEqual(["b", "a"]);
    expect(mouldsNeeded(0, 5)).toBe(0);
    expect(mouldsNeeded(11, 10)).toBe(2);
  });
  it("what the site needs first comes first, and a planner's own group is kept", () => {
    const g = groupItems([panel("a", 9), panel("b", 1, 4000, { type_code: "PP", type_name: "Partition", need_by: "2027-01-02" }), panel("c", 1, 4000, { type_code: "PP", type_name: "Partition", group_key: "IPL|250|plain" })], 10);
    expect(g[0].items[0].id).toBe("b");
    expect(g[1].items.map((i) => i.id).sort()).toEqual(["a", "c"]);
    expect(g[1].label).toBe("Insulated panel, 250 mm, plain");
  });
});

describe("the suggestion for precast", () => {
  it("keeps a group on one mould, day after day, and never breaks a rule", () => {
    const items = [panel("a", 5), panel("b", 3, 4000)];
    const b = board({ entries: [entry({ id: "x", mould_id: "m1", plan_date: "2026-12-23" })] });
    const p = suggestPrecast(groupItems(items, 8), b, days, 8);
    expect(p).toMatchObject({ unplaced: 0, moulds: 1, lastDay: "2026-12-30" });
    expect(p.suggestions[0].mould_id).toBe("m2");
    expect(p.suggestions.map((s) => s.element_item_id)).toEqual(["a", "a", "a", "a", "a", "b", "b", "b"]);
    const placed: ReturnType<typeof entry>[] = [...(b.entries as ReturnType<typeof entry>[])];
    for (const s of p.suggestions) {
      expect(placementProblem({ element: items.find((i) => i.id === s.element_item_id)!, mould: b.moulds.find((m) => m.id === s.mould_id)!, day: s.plan_date, today: TODAY, settings, entries: placed })).toBeNull();
      placed.push(entry({ id: s.key, mould_id: s.mould_id, plan_date: s.plan_date }));
    }
  });
  it("uses the free castings of a mould that takes more than one a day", () => {
    const p = suggestPrecast(groupItems([panel("a", 4)], 2), board({ moulds: [mould({ casts_per_day: 2 })] }), days, 4);
    expect(p.suggestions.map((s) => s.plan_date)).toEqual(["2026-12-22", "2026-12-22", "2026-12-23", "2026-12-23"]);
  });
  it("respects the types a mould takes, a mould that is down and what is already suggested", () => {
    const m = [mould({ id: "m1", accepts: ["PP"] }), mould({ id: "m2", down_from: "2026-12-22", down_to: null }), mould({ id: "m3" })];
    const g = groupItems([panel("a", 2)], 2);
    const one = suggestPrecast(g, board({ moulds: m }), days, 2);
    expect(new Set(one.suggestions.map((s) => s.mould_id))).toEqual(new Set(["m3"]));
    const two = suggestPrecast(g, board({ moulds: m }), days, 2, one.suggestions);
    expect(two.suggestions.map((s) => s.plan_date)).toEqual(["2026-12-24", "2026-12-26"]);
  });
  it("says how many pieces found no place", () => {
    const p = suggestPrecast(groupItems([panel("a", 20)], 20), board({ moulds: moulds(1) }), days, 20);
    expect(p.suggestions).toHaveLength(15);
    expect(p.unplaced).toBe(5);
  });
});

describe("the suggestion for hollow core", () => {
  it("fills each line with one pattern up to its length, a started line with its own", () => {
    const items = [slab("a", 30, 8000), slab("b", 10, 6000, 150, 5)];
    const entries = [entry({ id: "z", mould_id: "l2", plan_date: "2026-12-22", slot_no: null, length_m: 100, thickness_mm: 150, strands: 5 })];
    const p = fillLines(items, board({ moulds: [line("l1"), line("l2"), line("l3")], entries }), "2026-12-22");
    const n = (id: string) => p.suggestions.filter((s) => s.mould_id === id);
    expect(n("l1")).toHaveLength(15);
    expect(n("l2").map((s) => s.element_item_id)).toEqual(["b", "b", "b", "b"]);
    expect(n("l3")).toHaveLength(15);
    expect(p.unplaced).toBe(6);
  });
  it("does nothing on a day that has passed or is closed, and counts what is already suggested", () => {
    const b = board({ moulds: [line("l1")] });
    expect(fillLines([slab("a", 5, 6000)], b, TODAY).suggestions).toHaveLength(0);
    const one = fillLines([slab("a", 25, 6000)], b, "2026-12-22");
    expect(one.suggestions).toHaveLength(20);
    expect(fillLines([slab("a", 25, 6000)], b, "2026-12-22", one.suggestions).suggestions).toHaveLength(0);
  });
});

describe("a mould that goes down", () => {
  it("moves its pieces to the same day elsewhere, else later, and leaves what is cast", () => {
    const entries = [entry({ id: "c", plan_date: "2026-12-22", status: "cast" }), entry({ id: "a", plan_date: "2026-12-23" }), entry({ id: "b", plan_date: "2026-12-24" }), entry({ id: "o", mould_id: "m2", plan_date: "2026-12-24" })];
    const p = rehomeMould("m1", "2026-12-22", null, [item({ remaining: 0 })], { ...board({ moulds: moulds(2) }), entries }, days);
    expect(p.suggestions.map((s) => [s.entry_id, s.mould_id, s.plan_date])).toEqual([["a", "m2", "2026-12-23"], ["b", "m2", "2026-12-26"]]);
    expect(p).toMatchObject({ late: 1, unplaced: 0 });
  });
});

describe("figures", () => {
  it("counts every piece once and keeps suggested apart", () => {
    const i = item({ pieces: 5, states: "crp..", remaining: 2 });
    const s = suggestPrecast(groupItems([{ ...i, remaining: 1 }], 5), board(), days, 5).suggestions;
    expect(progressOf([i], s)).toMatchObject({ cast: 1, released: 1, planned: 1, suggested: 1, none: 1, total: 5 });
    expect(dayStat("2026-12-22", [entry()], s, new Map([[i.id, i]]))).toMatchObject({ planned: 1, suggested: 1, total: 2, volume_m3: 6 });
  });
  it("the room of a day is the moulds in use", () => {
    expect(dayCapacity([...moulds(4), mould({ id: "d", down_from: "2026-12-22" }), mould({ id: "o", active: false }), line("l1")], "2026-12-22")).toBe(4);
  });
});
