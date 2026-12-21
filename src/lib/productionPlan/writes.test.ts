import { describe, expect, it } from "vitest";
import { castChange, castingOverflow, decideBulk, decideMoves, EMPTY_DETAIL, isSource, lineOverflow, patchItemDetails, type BulkInput, type MovesInput } from "./writes";
import { entry, item, mould } from "./testkit";
import type { PlanItem, PlanMould } from "./types";

const TODAY = "2026-12-21";
const settings = { workingDays: [1, 2, 3, 4, 5], closedDays: [] as string[] };
const slab = (id: string, len: number, p: Partial<PlanItem> = {}) => item({ id, sku: id, type_code: "HC", board: "hollow_core", pieces: 20, remaining: 20, shape: { width_mm: len, height_mm: 1200, thickness_mm: 200, strands: 7, openings: null }, ...p });
const line = (p: Partial<PlanMould> = {}) => mould({ id: "L1", name: "Bay 1 line 1", board: "hollow_core", table_no: null, slot: null, length_m: 125, ...p });

const bulk = (p: Partial<BulkInput> & Pick<BulkInput, "places">): BulkInput => ({
  items: new Map([["i1", item({ id: "i1", pieces: 3, remaining: 3 })]]), moulds: new Map([["m1", mould({ id: "m1" })], ["m2", mould({ id: "m2" })]]),
  onBoard: [], usedPieces: new Map(), closedProjects: new Set(), today: TODAY, settings, ...p,
});

describe("a bulk place", () => {
  it("takes the places it can in order, gives each the lowest free piece and slot, and names the one it refuses", () => {
    const r = decideBulk(bulk({ places: [
      { element_item_id: "i1", mould_id: "m1", plan_date: "2026-12-22" },
      { element_item_id: "i1", mould_id: "m1", plan_date: "2026-12-22" },
      { element_item_id: "i1", mould_id: "m2", plan_date: "2026-12-22" },
    ] }));
    expect(r.accepted.map((a) => [a.index, a.piece_no, a.slot_no, a.mould.id])).toEqual([[0, 1, 1, "m1"], [2, 2, 1, "m2"]]);
    expect(r.refused).toEqual([{ index: 1, sku: "IPL-1", why: "That place is taken: one casting per mould per day" }]);
  });
  it("counts the pieces already planned and stops at the last one", () => {
    const r = decideBulk(bulk({ usedPieces: new Map([["i1", new Set([1, 3])]]), places: [
      { element_item_id: "i1", mould_id: "m1", plan_date: "2026-12-22" },
      { element_item_id: "i1", mould_id: "m2", plan_date: "2026-12-22" },
    ] }));
    expect(r.accepted.map((a) => a.piece_no)).toEqual([2]);
    expect(r.refused[0].why).toBe("All pieces of IPL-1 are planned");
  });
  it("refuses a past day, a closed project, a foreign id and a locked drawing, each with its reason", () => {
    const r = decideBulk(bulk({
      closedProjects: new Set(["pc"]),
      items: new Map([["i1", item({ id: "i1" })], ["ic", item({ id: "ic", sku: "IC", project_id: "pc" })], ["il", item({ id: "il", sku: "IL", lock: "Drawing not approved" })]]),
      places: [
        { element_item_id: "i1", mould_id: "m1", plan_date: "2026-12-21" },
        { element_item_id: "ic", mould_id: "m1", plan_date: "2026-12-22" },
        { element_item_id: "other", mould_id: "m1", plan_date: "2026-12-22" },
        { element_item_id: "i1", mould_id: "foreign", plan_date: "2026-12-22" },
        { element_item_id: "il", mould_id: "m1", plan_date: "2026-12-22" },
        { element_item_id: "i1", mould_id: "m1", plan_date: "soon" },
      ],
    }));
    expect(r.accepted).toEqual([]);
    expect(r.refused.map((x) => x.why)).toEqual(["That day has passed or is running. Pick a later day.", "The project is closed", "That element is not in this workspace", "That mould is not in this workspace", "IL waits for an approved drawing", "Choose a day"]);
  });
  it("fills a hollow-core line by length and copies the shape onto the row; a slab that does not fit is refused, a later shorter one still goes", () => {
    const items = new Map([["a", slab("a", 60000)], ["b", slab("b", 60000)], ["c", slab("c", 10000)]]);
    const r = decideBulk(bulk({ items, moulds: new Map([["L1", line()]]), places: ["a", "b", "c"].map((id) => ({ element_item_id: id, mould_id: "L1", plan_date: "2026-12-22" })) }));
    expect(r.accepted.map((a) => a.item.id)).toEqual(["a", "b"]);
    expect(r.accepted[0]).toMatchObject({ slot_no: null, length_m: 60, thickness_mm: 200, strands: 7 });
    expect(r.refused[0]).toMatchObject({ index: 2, why: "This line is full: 125 m is the limit" });
  });
  it("holds a line to one thickness and strand pattern, counting what is already on it", () => {
    const items = new Map([["a", slab("a", 10000, { shape: { width_mm: 10000, height_mm: 1200, thickness_mm: 265, strands: 9, openings: null } })]]);
    const on = [{ id: "e0", mould_id: "L1", plan_date: "2026-12-22", slot_no: null, length_m: 20, thickness_mm: 200, strands: 7 }];
    const r = decideBulk(bulk({ items, onBoard: on, moulds: new Map([["L1", line()]]), places: [{ element_item_id: "a", mould_id: "L1", plan_date: "2026-12-22" }] }));
    expect(r.accepted).toEqual([]);
    expect(r.refused[0].why).toMatch(/This line is 200 mm with 7 strands/);
  });
  it("lets projects mix on a line", () => {
    const items = new Map([["a", slab("a", 20000, { project_id: "p1" })], ["b", slab("b", 20000, { project_id: "p2" })]]);
    const r = decideBulk(bulk({ items, moulds: new Map([["L1", line()]]), places: ["a", "b"].map((id) => ({ element_item_id: id, mould_id: "L1", plan_date: "2026-12-22" })) }));
    expect(r.accepted).toHaveLength(2);
  });
  it("a hollow-core slab does not go on a casting table", () => {
    const r = decideBulk(bulk({ items: new Map([["a", slab("a", 10000)]]), places: [{ element_item_id: "a", mould_id: "m1", plan_date: "2026-12-22" }] }));
    expect(r.refused[0].why).toBe("a is hollow core and needs a line");
  });
  it("validates the source", () => {
    expect(isSource("excel")).toBe(true);
    expect(isSource("robot")).toBe(false);
  });
});

describe("what a second planner's rows leave behind", () => {
  const row = (id: string, len: number, t = 200, s = 7) => ({ id, length_m: len, thickness_mm: t, strands: s });
  it("takes back the newest rows that went over the line length", () => {
    expect(lineOverflow(125, [row("a", 60), row("b", 60), row("c", 10)])).toEqual(["c"]);
    expect(lineOverflow(125, [row("a", 60), row("b", 60), row("c", 5)])).toEqual([]);
  });
  it("takes back the newest rows that mixed patterns", () => {
    expect(lineOverflow(125, [row("a", 20), row("b", 20, 265, 9), row("c", 20)])).toEqual(["b"]);
  });
  it("takes back the castings past the mould's limit", () => {
    expect(castingOverflow(1, [{ id: "a" }, { id: "b" }])).toEqual(["b"]);
    expect(castingOverflow(2, [{ id: "a" }, { id: "b" }])).toEqual([]);
  });
});

describe("moving pieces, all or none", () => {
  const e = (id: string, mould_id: string, plan_date: string, p = {}) => entry({ id, element_item_id: "i1", mould_id, plan_date, ...p });
  const base = (moves: MovesInput["moves"], entries: ReturnType<typeof e>[], onBoard: MovesInput["onBoard"] = entries): MovesInput => ({
    moves, entries: new Map(entries.map((x) => [x.id, x])), items: new Map([["i1", item({ id: "i1", remaining: 0 })]]), moulds: new Map([["m1", mould({ id: "m1" })], ["m2", mould({ id: "m2" })]]),
    onBoard, today: TODAY, settings,
  });
  it("lets two pieces swap places, because the moving ones leave first", () => {
    const a = e("a", "m1", "2026-12-22"), b = e("b", "m2", "2026-12-22");
    const r = decideMoves(base([{ id: "a", mould_id: "m2", plan_date: "2026-12-22" }, { id: "b", mould_id: "m1", plan_date: "2026-12-22" }], [a, b]));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.rows.map((x) => [x.id, x.mould.id, x.slot_no])).toEqual([["a", "m2", 1], ["b", "m1", 1]]);
  });
  it("refuses everything and names the piece when one does not fit", () => {
    const a = e("a", "m1", "2026-12-22"), b = e("b", "m2", "2026-12-23"), c = e("c", "m2", "2026-12-24");
    const r = decideMoves(base([{ id: "a", mould_id: "m2", plan_date: "2026-12-24" }, { id: "b", mould_id: "m1", plan_date: "2026-12-23" }], [a, b, c]));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.refused).toEqual([{ index: 0, sku: "IPL-1", why: "That place is taken: one casting per mould per day" }]);
  });
  it("never moves a cast piece, and refuses a piece that is not in this workspace", () => {
    const a = e("a", "m1", "2026-12-22", { status: "cast" });
    const r = decideMoves(base([{ id: "a", mould_id: "m2", plan_date: "2026-12-23" }, { id: "zz", mould_id: "m2", plan_date: "2026-12-23" }], [a]));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.refused.map((x) => x.why)).toEqual(["IPL-1 is cast and cannot move", "That piece is not in this workspace"]);
  });
  it("moves a mould's pieces onto the next days together", () => {
    const a = e("a", "m1", "2026-12-22"), b = e("b", "m1", "2026-12-23");
    const r = decideMoves(base([{ id: "a", mould_id: "m2", plan_date: "2026-12-22" }, { id: "b", mould_id: "m2", plan_date: "2026-12-23" }], [a, b]));
    expect(r.ok && r.rows).toHaveLength(2);
  });
});

describe("casting", () => {
  const base = { status: "planned" as const, plan_date: "2026-12-21", released_at: null, sku: "W-1" };
  it("casts a planned or released piece whose day has come", () => {
    expect(castChange(base, true, TODAY)).toEqual({ ok: true, status: "cast", castNow: true });
    expect(castChange({ ...base, status: "released" }, true, TODAY)).toMatchObject({ ok: true, status: "cast" });
    expect(castChange({ ...base, plan_date: "2026-12-20" }, true, TODAY).ok).toBe(true);
  });
  it("refuses a piece whose day is in the future, one already cast, and one in repair", () => {
    expect(castChange({ ...base, plan_date: "2026-12-22" }, true, TODAY).ok).toBe(false);
    expect(castChange({ ...base, status: "cast" }, true, TODAY)).toEqual({ ok: false, error: "W-1 is already cast" });
    expect(castChange({ ...base, status: "repair" }, true, TODAY).ok).toBe(false);
  });
  it("taking the mark back returns to released when it was released, else planned", () => {
    expect(castChange({ ...base, status: "cast", released_at: "2026-12-18T08:00:00Z" }, false, TODAY)).toEqual({ ok: true, status: "released", castNow: false });
    expect(castChange({ ...base, status: "cast" }, false, TODAY)).toEqual({ ok: true, status: "planned", castNow: false });
    expect(castChange(base, false, TODAY).ok).toBe(false);
  });
});

describe("what a planner may say about an item", () => {
  const eff = { width_mm: 5000, height_mm: 3400, openings: [] as { x: number; y: number; w: number; h: number }[] };
  it("sets the fields it is given, marks each 'user' and lists what changed", () => {
    const r = patchItemDetails({ thickness_mm: 250, side: " Elevation 3 ", strands: 7 }, EMPTY_DETAIL, eff);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.row).toMatchObject({ thickness_mm: 250, side: "Elevation 3", strands: 7, sources: { thickness_mm: "user", side: "user", strands: "user" } });
      expect(r.changes.map((c) => c.field)).toEqual(["Thickness", "Strands", "Side"]);
    }
  });
  it("null clears the field and where it came from; reading nothing else from the body", () => {
    const cur = { ...EMPTY_DETAIL, thickness_mm: 250, sources: { thickness_mm: "ai" as const } };
    const r = patchItemDetails({ thickness_mm: null, tenant_id: "x", sources: { a: 1 } }, cur, eff);
    expect(r.ok && r.row).toMatchObject({ thickness_mm: null, sources: {} });
  });
  it("refuses a number outside its range", () => {
    expect(patchItemDetails({ thickness_mm: 0 }, EMPTY_DETAIL, eff).ok).toBe(false);
    expect(patchItemDetails({ thickness_mm: 5001 }, EMPTY_DETAIL, eff).ok).toBe(false);
    expect(patchItemDetails({ strands: 61 }, EMPTY_DETAIL, eff).ok).toBe(false);
    expect(patchItemDetails({ strands: 2.5 }, EMPTY_DETAIL, eff).ok).toBe(false);
    expect(patchItemDetails({ width_mm: 200_001 }, EMPTY_DETAIL, eff).ok).toBe(false);
    expect(patchItemDetails({ board: "wall" }, EMPTY_DETAIL, eff).ok).toBe(false);
  });
  it("keeps openings inside the size the panel will have", () => {
    const door = [{ x: 500, y: 0, w: 900, h: 2100 }];
    expect(patchItemDetails({ openings: door }, EMPTY_DETAIL, eff).ok).toBe(true);
    expect(patchItemDetails({ openings: [{ x: 4500, y: 0, w: 900, h: 2100 }] }, EMPTY_DETAIL, eff).ok).toBe(false);
    expect(patchItemDetails({ openings: door, width_mm: 1200 }, EMPTY_DETAIL, eff).ok).toBe(false);
    expect(patchItemDetails({ width_mm: 1200 }, { ...EMPTY_DETAIL, openings: door }, eff).ok).toBe(false);
    expect(patchItemDetails({ openings: [] }, EMPTY_DETAIL, eff)).toMatchObject({ ok: true, row: { openings: [] } });
  });
  it("answers no change when the same value is sent again", () => {
    const r = patchItemDetails({ strands: 7 }, { ...EMPTY_DETAIL, strands: 7, sources: { strands: "user" } }, eff);
    expect(r.ok && r.changes).toEqual([]);
  });
});
