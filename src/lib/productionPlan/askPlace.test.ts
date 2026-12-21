import { describe, expect, it } from "vitest";
import { askPrompt, itemsNamed, localAsk, parseAsk, type AskCtx } from "./ask";
import { boardWeeks } from "./planners";
import { entry, item, mould } from "./testkit";
import type { PlanBoard } from "./types";
import { findDay, mouldsNamed } from "./words";

// 2026-12-21 is a Monday. Working days Saturday to Thursday.
const TODAY = "2026-12-21";
const settings = { workingDays: [6, 0, 1, 2, 3, 4], closedDays: [], hollowCoreTypes: ["HCS"] };
const base: PlanBoard = {
  pending: false,
  moulds: [mould({ id: "a20", table_no: 20, slot: "A" }), mould({ id: "b20", table_no: 20, slot: "B", name: "Table 20 mould B" }), mould({ id: "a21", table_no: 21, slot: "A", name: "Table 21 mould A" }), mould({ id: "l1", name: "Bay 1 Line 1", board: "hollow_core", table_no: null, slot: null, bay: "1", length_m: 125 })],
  entries: [entry({ id: "e1", mould_id: "a21", plan_date: "2026-12-23", element_item_id: "one", sku: "ZT-IPL-9001" })],
  items: [
    item({ id: "pp", sku: "ZT-PP-9003", pieces: 2, remaining: 2, states: ".." }),
    item({ id: "one", sku: "ZT-IPL-9001", pieces: 1, planned: 1, remaining: 0, states: "p" }),
    item({ id: "ipl", sku: "ZT-IPL-1001", pieces: 1, remaining: 1, states: ".", lock: "Drawing not released", lock_why: "This drawing is still a draft. Release it, then the piece can be planned." }),
    item({ id: "zz", sku: "ZZ-ZT-IPL-1001", pieces: 1, remaining: 1, states: ".", side: "Elevation 5", project_id: "p2", project_name: "Rimal Garden" }),
    item({ id: "hc", sku: "HCS-30", type_code: "HCS", board: "hollow_core", pieces: 3, remaining: 3, states: "...", side: null, shape: { width_mm: 6000, height_mm: 1200, thickness_mm: 200, openings: null, strands: 6 } }),
  ],
  projects: [{ id: "p1", name: "Block B2", ref: null }, { id: "p2", name: "Rimal Garden", ref: null }], needs: [], settings, today: TODAY, weekStart: "2026-12-19", weeks: boardWeeks("2026-12-19", settings),
  canEdit: true, isAdmin: true, ordersWired: false, aiReady: true,
};
const ctx = (p: Partial<PlanBoard> = {}): AskCtx => ({ board: { ...base, ...p } });
const ask = (q: string, c = ctx()) => localAsk(q, c);
const places = (q: string, c = ctx()) => { const a = ask(q, c); return a?.action.kind === "place" ? a.action : a?.say ?? null; };

describe("words", () => {
  it("finds the day in a sentence, the longest wording first", () => {
    expect(findDay("on next sunday", TODAY)).toBe("2026-12-27");
    expect(findDay("sunday 3 january please", TODAY)).toBe("2027-01-03");
    expect(findDay("whenever you can", TODAY)).toBeNull();
  });
  it("finds a mould, both moulds of a table, a wrong one and none", () => {
    expect(mouldsNamed("on 20 b", base.moulds)!.map((m) => m.id)).toEqual(["b20"]);
    expect(mouldsNamed("on table 20 next sunday", base.moulds)!.map((m) => m.id)).toEqual(["a20", "b20"]);
    expect(mouldsNamed("on table 99", base.moulds)).toEqual([]);
    expect(mouldsNamed("on 99c", base.moulds)).toEqual([]);
    expect(mouldsNamed("next sunday", base.moulds)).toBeNull();
  });
});

describe("put a piece on a mould", () => {
  it("the sentence of the live test", () => {
    const a = ask("plan ZT-PP-9003 on table 20 next Sunday")!;
    expect(a.action).toEqual({ kind: "place", element_item_id: "pp", places: [{ mould_id: "a20", day: "2026-12-27" }] });
    expect(a.say).toBe("Plan one piece of ZT-PP-9003 on 20A, Sun 27 Dec?");
  });
  it("several pieces take several places", () => {
    expect(places("put 2 pieces of zt pp 9003 on table 20 on 27 December")).toMatchObject({ places: [{ mould_id: "a20", day: "2026-12-27" }, { mould_id: "b20", day: "2026-12-27" }] });
    expect(places("plan both ZT-PP-9003 on 20B tomorrow")).toMatchObject({ places: [{ mould_id: "b20", day: "2026-12-22" }, { mould_id: "b20", day: "2026-12-23" }] });
    expect(ask("plan 9 pcs of ZT-PP-9003 on 20A")!.say).toContain("Only 2 are left to plan");
  });
  it("without a mould or a day it takes the first free place", () => {
    expect(places("plan ZT-PP-9003")).toMatchObject({ places: [{ mould_id: "a20", day: "2026-12-22" }] });
    expect(places("plan HCS-30 on line 1 on Saturday")).toMatchObject({ places: [{ mould_id: "l1", day: "2026-12-26" }] });
  });
  it("a taken place, a day off and a day that has passed: the reason and the next free place", () => {
    const taken = ask("plan ZT-PP-9003 on 21A on 23 December")!;
    expect(taken.say).toMatch(/21A on Wed 23 Dec: That place is taken.*next free place is 21A, Thu 24 Dec/);
    expect(taken.action).toMatchObject({ places: [{ mould_id: "a21", day: "2026-12-24" }] });
    expect(ask("plan ZT-PP-9003 on 20A on Friday")!.say).toMatch(/does not work on Fri 25 Dec.*20A, Sat 26 Dec/);
    expect(ask("plan ZT-PP-9003 on 20A today")!.say).toMatch(/passed or is running.*20A, Tue 22 Dec/);
  });
  it("a place suggested for another piece is not free", () => {
    const suggestions = [{ key: "s", element_item_id: "zz", mould_id: "a20", plan_date: "2026-12-27", group: "", group_label: "", why: "" }];
    expect(localAsk("plan ZT-PP-9003 on table 20 next Sunday", { ...ctx(), suggestions })!.action).toMatchObject({ places: [{ mould_id: "b20" }] });
  });
  it("moves the one planned piece", () => {
    expect(places("move ZT-IPL-9001 to 20A on Thursday")).toEqual({ kind: "place", element_item_id: "one", places: [{ mould_id: "a20", day: "2026-12-24" }], entry_id: "e1" });
    expect(ask("move ZT-IPL-9001 to 20A on Thursday")!.say).toBe("Move ZT-IPL-9001 to 20A, Thu 24 Dec?");
  });
  it("refuses what cannot be planned, a wrong mould and a day off the board", () => {
    expect(ask("plan ZT-IPL-1001 on 20A")).toMatchObject({ action: { kind: "answer" }, say: expect.stringContaining("still a draft") });
    expect(ask("plan ZT-PP-9003 on 99C")).toMatchObject({ action: { kind: "answer" }, say: expect.stringContaining("could not find that mould") });
    expect(ask("plan ZT-PP-9003 on 20A on 3 March 2027")).toMatchObject({ action: { kind: "answer" }, say: expect.stringContaining("not on the board") });
    expect(ask("plan HCS-30 on 20A")!.action.kind).toBe("answer");
    expect(ask("plan ZT-PP-9003 in 6 days")).toBeNull();
  });
  it("two projects with one element number: it does not choose", () => {
    const items = [...base.items, item({ id: "pp2", sku: "ZT-PP-9003", project_id: "p2" })];
    expect(ask("plan ZT-PP-9003 on 20A", ctx({ items }))).toMatchObject({ action: { kind: "answer" }, say: expect.stringContaining("More than one project") });
    expect(parseAsk({ say: "x", kind: "place", sku: "ZT-PP-9003" }, ctx({ items })).say).toContain("More than one project");
  });
  it("the model's place goes through the same rules", () => {
    expect(parseAsk({ say: "Done!", kind: "place", sku: "zt pp 9003", mould: "20A", day: "2026-12-27", pieces: null }, ctx())).toEqual(ask("plan ZT-PP-9003 on 20A next Sunday"));
    for (const bad of [{ sku: "NOPE" }, { sku: "ZT-PP-9003", day: "soon" }, { sku: "ZT-PP-9003", pieces: 1.5 }, { sku: "ZT-PP-9003", mould: "99C" }]) expect(parseAsk({ say: "Done!", kind: "place", ...bad }, ctx()).action.kind).toBe("answer");
  });
});

describe("what is not planned yet", () => {
  it("the question of the live test, with the reasons", () => {
    const a = ask("which pieces are not planned yet and why?")!;
    expect(a.say).toContain("6 pieces can be planned now: HCS-30 (3), ZT-PP-9003 (2), ZZ-ZT-IPL-1001.");
    expect(a.say).toContain("1 piece waits (drawing not released): ZT-IPL-1001.");
    expect(a.action).toEqual({ kind: "todo", board: "precast" });
  });
  it("other wordings, one project, one side, one element", () => {
    for (const q of ["unplanned pieces", "How many pieces are left to plan?", "What is still to be planned?", "show the pieces not yet planned"]) expect(ask(q)!.action.kind).toBe("todo");
    expect(ask("which pieces are not planned in Rimal Garden?")!.say).toBe("1 piece in Rimal Garden can be planned now: ZZ-ZT-IPL-1001.");
    expect(ask("what is not planned on elevation 5?")!.say).toContain("on Elevation 5");
    expect(ask("why is ZT-IPL-1001 not planned?")!.say).toContain("still a draft");
    expect(ask("Will the unplanned pieces be ready by 20 January?")).toBeNull();
  });
  it("says so when nothing is left", () => {
    expect(ask("which pieces are not planned yet", ctx({ items: [base.items[1]] }))!.say).toBe("Every piece is planned.");
  });
  it("gives the model the pieces and their reasons, not only a count", () => {
    expect(askPrompt(ctx(), "what about the rest?")).toContain('"waiting":[{"sku":"ZT-IPL-1001","left":1,"why":"This drawing is still a draft');
  });
});

it("a code inside a longer code is not named by it", () => {
  expect(itemsNamed("where is ZZ-ZT-IPL-1001?", base.items).map((i) => i.id)).toEqual(["zz"]);
  expect(itemsNamed("ZT-IPL-1001 and ZZ-ZT-IPL-1001", base.items).map((i) => i.id).sort()).toEqual(["ipl", "zz"]);
});
