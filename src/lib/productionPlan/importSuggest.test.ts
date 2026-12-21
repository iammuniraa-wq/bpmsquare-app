import { describe, expect, it } from "vitest";
import { planFromList } from "./importSuggest";
import type { ListRow } from "./importList";
import { boardWeeks } from "./planners";
import { entry, item, mould } from "./testkit";

const TODAY = "2026-12-21";
const settings = { workingDays: [6, 0, 1, 2, 3, 4], closedDays: [], hollowCoreTypes: [] };
const weeks = boardWeeks("2026-12-19", settings);
const moulds = [mould({ id: "m14a", table_no: 14, slot: "A" }), mould({ id: "m14b", table_no: 14, slot: "B" }), mould({ id: "hl1", name: "Line 1", board: "hollow_core", table_no: null, slot: null, length_m: 12 })];
const items = new Map([
  ["i1", item({ id: "i1", sku: "IPL-1", remaining: 3, pieces: 3 })],
  ["i2", item({ id: "i2", sku: "IPL-2", remaining: 1, pieces: 1 })],
  ["h1", item({ id: "h1", sku: "HCS-1", board: "hollow_core", type_code: "HCS", remaining: 4, pieces: 4, shape: { width_mm: 5000, height_mm: 1200, thickness_mm: 200, openings: null, strands: 6 } })],
]);
const row = (p: Partial<ListRow>): ListRow => ({ row: 2, sku: "x", qty: 1, mould: null, date: null, item_id: "i1", note: null, ...p });
const board = (entries = [entry({ id: "e1", mould_id: "m14a", plan_date: "2026-12-27" })]) => ({ moulds, entries, today: TODAY, settings, weeks });

describe("planFromList", () => {
  it("puts a row with a mould and a day exactly there", () => {
    const p = planFromList([row({ qty: 1, mould: "14 b", date: "2026-12-27" })], items, board(), 3);
    expect(p.suggestions).toHaveLength(1);
    expect(p.suggestions[0]).toMatchObject({ element_item_id: "i1", mould_id: "m14b", plan_date: "2026-12-27" });
  });
  it("says why a place is refused", () => {
    const other = planFromList([row({ item_id: "h1", mould: "14A", date: "2026-12-28" })], items, board(), 3);
    expect(other.suggestions).toHaveLength(0);
    expect(other.left[0].why).toContain("needs a line");
    const past = planFromList([row({ mould: "14B", date: "2026-12-20" })], items, board(), 3);
    expect(past.left[0].why).toContain("passed");
    const unknown = planFromList([row({ mould: "99Z", date: "2026-12-27" })], items, board(), 3);
    expect(unknown.left[0].why).toContain("no mould called");
    expect(other.message).toContain("Nothing could be placed");
  });
  it("a taken place or a second piece goes to the next free day of the same mould, and it is said", () => {
    const p = planFromList([row({ qty: 2, mould: "14B", date: "2026-12-28" })], items, board(), 3);
    expect(p.suggestions.map((s) => [s.mould_id, s.plan_date])).toEqual([["m14b", "2026-12-28"], ["m14b", "2026-12-29"]]);
    expect(p.left).toEqual([]);
    expect(p.message).toContain("1 piece moved to the next free day: IPL-1 on 14B, Tue 29 Dec");
    const taken = planFromList([row({ mould: "14A", date: "2026-12-27" })], items, board(), 3);
    expect(taken.suggestions[0].plan_date).toBe("2026-12-28");
  });
  it("never moves a day that has passed, and says every reason with the day in words", () => {
    const p = planFromList([row({ mould: "14B", date: "2026-12-20" }), row({ mould: "14B", date: "2026-12-28" })], items, board(), 3);
    expect(p.suggestions).toHaveLength(1);
    expect(p.message).toMatch(/could not be placed: IPL-1 \(14B on Sun 20 Dec: That day has passed/);
  });
  it("rows without a place get one from the planner, for just their quantity", () => {
    const p = planFromList([row({ qty: 2 }), row({ row: 3, item_id: "i2", qty: 1 })], items, board(), 2);
    expect(p.suggestions).toHaveLength(3);
    expect(p.suggestions.filter((s) => s.element_item_id === "i1")).toHaveLength(2);
    expect(p.suggestions.every((s) => s.plan_date > TODAY)).toBe(true);
    const keys = new Set(p.suggestions.map((s) => s.key));
    expect(keys.size).toBe(3);
  });
  it("a day without a mould means that day or later", () => {
    const p = planFromList([row({ qty: 1, date: "2026-12-29" })], items, board(), 1);
    expect(p.suggestions[0].plan_date >= "2026-12-29").toBe(true);
  });
  it("never plans more than is left, over several rows", () => {
    const p = planFromList([row({ qty: 2 }), row({ row: 3, qty: 2 })], items, board(), 3);
    expect(p.suggestions).toHaveLength(3);
    expect(p.left[0]).toMatchObject({ sku: "IPL-1", pieces: 1 });
    expect(p.left[0].why).toContain("only");
  });
  it("hollow-core rows are filled onto lines", () => {
    const p = planFromList([row({ item_id: "h1", qty: 4 })], items, board(), 3);
    expect(p.suggestions.length).toBeGreaterThan(0);
    expect(p.suggestions.every((s) => s.mould_id === "hl1")).toBe(true);
    expect(p.suggestions.length + p.left.reduce((s, l) => s + l.pieces, 0)).toBe(4);
  });
  it("ignores rows that did not match, and an empty list", () => {
    expect(planFromList([row({ item_id: null, note: "No item" })], items, board(), 3).suggestions).toEqual([]);
    expect(planFromList([], items, board(), 3)).toMatchObject({ placed: 0, left: [] });
  });
});
