import { describe, expect, it } from "vitest";
import { buildingsOf } from "@/lib/productionPlan/planners";
import { entry, item, mould } from "@/lib/productionPlan/testkit";
import type { PlanSettings, SiteNeed } from "@/lib/productionPlan/types";
import { bandColumns, buildingPatch, gapWords, groupPatch, lastCastDay, needSideFor, needsYou, scopeItems, shortDate, sideWord, dayShort, type NeedsInput } from "./dashboardFacts";
import { VIEW_TIPS } from "./viewTips";
import { tipTextProblems } from "@/lib/infoTip";

const TODAY = "2026-12-21";
const settings: PlanSettings = { workingDays: [6, 0, 1, 2, 3, 4], closedDays: [], hollowCoreTypes: ["HC"] };
const base = (p: Partial<NeedsInput> = {}): NeedsInput => ({ items: [], entries: [], suggestions: [], moulds: [], needs: [], today: TODAY, settings, ordersWired: false, ...p });
const need = (p: Partial<SiteNeed> = {}): SiteNeed => ({ project_id: "p1", building: "B2", side: "Elevation 3", need_by: "2026-12-28", ...p });
const line = (id: string, p = {}) => mould({ id, name: id, board: "hollow_core", table_no: null, slot: null, length_m: 125, ...p });
const slab = (id: string, p = {}) => item({ id, sku: id, type_code: "HC", board: "hollow_core", remaining: 3, pieces: 3, states: "...", shape: { width_mm: 6000, height_mm: 1200, thickness_mm: 200, strands: 7, openings: null }, ...p });

describe("needs you", () => {
  it("says nothing when there is nothing", () => {
    expect(needsYou(base({ items: [item()], moulds: [mould()] }))).toEqual([]);
  });

  it("names a side that is days late, with pieces still to plan", () => {
    const rows = needsYou(base({ items: [item({ remaining: 3, pieces: 5, states: "cc..." })], needs: [need({ need_by: "2026-12-18" })] }));
    expect(rows[0]).toMatchObject({ n: 3, title: "days late on Elevation 3", bad: true, act: { kind: "need", side: "Elevation 3" } });
    expect(rows[0].detail).toContain("3 pieces still to plan");
  });

  it("is late when the last planned piece falls after the need date", () => {
    const i = item({ remaining: 0, pieces: 2, planned: 2, states: "pp" });
    const rows = needsYou(base({ items: [i], entries: [entry({ plan_date: "2026-12-29" }), entry({ id: "e2", piece_no: 2, plan_date: "2026-12-30" })], needs: [need()] }));
    expect(rows[0]).toMatchObject({ n: 2, title: "days late on Elevation 3" });
    expect(rows[0].detail).toBe("B2: Last piece 30 Dec, site needs it 28 Dec");
  });

  it("asks to plan the pieces of a side that is on time", () => {
    const rows = needsYou(base({ items: [item({ remaining: 12, pieces: 12, states: ".".repeat(12) })], needs: [need({ need_by: "2027-01-10" })] }));
    expect(rows[0]).toMatchObject({ n: 12, title: "pieces to plan on Elevation 3", detail: "B2: Site needs them 10 Jan", bad: false });
  });

  it("puts a late need, then moulds down, then a piece past its day ahead of the rest, and keeps four", () => {
    const rows = needsYou(base({
      items: [item({ remaining: 3, pieces: 5, states: "pp..." , lock: null }), item({ id: "i2", sku: "L-1", lock: "Drawing not approved", remaining: 2 })],
      entries: [entry({ plan_date: "2026-12-18", status: "planned" })],
      suggestions: [{ key: "s1", element_item_id: "i1", mould_id: "m1", plan_date: "2026-12-23", group: "g", group_label: "g", why: "" }],
      moulds: [mould({ id: "m1", down_from: "2026-12-20", down_to: null })],
      needs: [need({ need_by: "2026-12-19" })],
    }));
    expect(rows.map((r) => r.id.split(":")[0])).toEqual(["late", "down", "passed", "suggested"]);
  });

  it("counts the hollow-core lines free on the next working day while slabs wait", () => {
    const rows = needsYou(base({ items: [slab("h1")], moulds: [line("l1"), line("l2"), line("l3")], entries: [entry({ id: "x", element_item_id: "h1", mould_id: "l1", plan_date: "2026-12-22", length_m: 6, thickness_mm: 200, strands: 7 })] }));
    expect(rows[0]).toMatchObject({ n: 2, title: "hollow-core lines free on Tue 22 Dec", act: { kind: "lines", day: "2026-12-22" } });
    expect(rows[0].detail).toBe("250 m can still be cast, slabs are waiting");
    expect(needsYou(base({ items: [slab("h1", { remaining: 0 })], moulds: [line("l1")] }))).toEqual([]);
  });

  it("lists refused pieces always, and waiting ones only when D365 orders are connected", () => {
    const e = [entry({ status: "released", erp_state: "failed", erp_error: "Item is blocked" }), entry({ id: "e2", piece_no: 2, status: "released", erp_state: "waiting" })];
    expect(needsYou(base({ items: [item()], entries: e })).map((r) => r.id)).toEqual(["refused"]);
    expect(needsYou(base({ items: [item()], entries: e, ordersWired: true })).map((r) => r.id)).toEqual(["refused", "waiting"]);
    expect(needsYou(base({ items: [item()], entries: e }))[0].detail).toBe("Item is blocked");
  });

  it("flags items without a size and locked drawings", () => {
    const noSize = item({ id: "n1", shape: { width_mm: null, height_mm: null, thickness_mm: null, openings: null, strands: null } });
    const rows = needsYou(base({ items: [noSize, item({ id: "l1", lock: "Drawing not released" })] }));
    expect(rows.map((r) => [r.id, r.n])).toEqual([["size", 1], ["locked", 1]]);
    expect(rows[0].act).toEqual({ kind: "piece", itemId: "n1" });
  });

  it("leaves out what the filter hides", () => {
    const hidden = item({ id: "gone", project_id: "p2" });
    expect(needsYou(base({ items: [item()], entries: [entry({ element_item_id: "gone", plan_date: "2026-12-10" })] }))).toEqual([]);
    expect(hidden.project_id).toBe("p2");
  });
});

describe("band", () => {
  it("makes a column per table with moulds A and B, then the moulds that are not on a table", () => {
    const cols = bandColumns([mould({ id: "b2", table_no: 2, slot: "B" }), mould({ id: "a1", table_no: 1, slot: "A" }), mould({ id: "a2", table_no: 2, slot: "A" }), mould({ id: "x", table_no: null, slot: null, name: "Bay mould" }), line("hc", {}), mould({ id: "off", table_no: null, slot: null, name: "Old sample", active: false })]);
    expect(cols.map((c) => [c.label, c.a?.id ?? null, c.b?.id ?? null])).toEqual([["1", "a1", null], ["2", "a2", "b2"], ["Bay mould", "x", null]]);
  });
});

describe("buildings and sides", () => {
  const items = [item({ id: "a", project_id: "p1", building: "B" }), item({ id: "b", project_id: "p2", project_name: "Tower", building: "B" }), item({ id: "c", project_id: "p1", building: "C", side: null })];
  it("fixes the project only when two projects share a building name", () => {
    const list = buildingsOf(items);
    expect(buildingPatch(list, "p1|C")).toEqual({ building: "C", side: null });
    expect(buildingPatch(list, "p2|B")).toEqual({ building: "B", side: null, projectId: "p2" });
    expect(buildingPatch(list, "nope")).toBeNull();
  });
  it("saves a site date for the picked side, or the whole building when it has no sides", () => {
    expect(needSideFor({ sides: ["Elevation 1", "Elevation 3"] }, "Elevation 3")).toBe("Elevation 3");
    expect(needSideFor({ sides: ["Elevation 1"] }, null)).toBeNull();
    expect(needSideFor({ sides: [] }, null)).toBe("");
    expect(needSideFor(null, null)).toBeNull();
  });
  it("narrows the items to the building and side", () => {
    const b = buildingsOf(items).find((x) => x.building === "C")!;
    expect(scopeItems(items, b, null).map((i) => i.id)).toEqual(["c"]);
    expect(scopeItems(items, null, "Elevation 3").map((i) => i.id)).toEqual(["a", "b"]);
    expect(scopeItems([slab("h")], null, null)).toEqual([]);
  });
  it("words a side by what is left", () => {
    expect(sideWord({ planned: 0, released: 0, cast: 4, repair: 0, suggested: 0, none: 0, total: 4 })).toBe("All cast");
    expect(sideWord({ planned: 2, released: 0, cast: 2, repair: 0, suggested: 0, none: 0, total: 4 })).toBe("All planned");
    expect(sideWord({ planned: 1, released: 0, cast: 1, repair: 0, suggested: 1, none: 3, total: 6 })).toBe("4 to plan");
    expect(sideWord({ planned: 0, released: 0, cast: 0, repair: 0, suggested: 0, none: 0, total: 0 })).toBe("No pieces");
  });
});

describe("group", () => {
  it("counts the casting days from tomorrow over working days only", () => {
    expect(lastCastDay(TODAY, 1, settings)).toBe("2026-12-22");
    expect(lastCastDay(TODAY, 5, settings)).toBe("2026-12-27");
    expect(lastCastDay(TODAY, 7, { ...settings, closedDays: ["2026-12-23"] })).toBe("2026-12-30");
  });
  it("compares the last cast day with the site date in words", () => {
    expect(gapWords("2026-12-26", "2026-12-30")).toEqual({ text: "Last cast 26 Dec, 4 days before the site needs it", late: false });
    expect(gapWords("2026-12-26", "2026-12-25")).toEqual({ text: "Last cast 26 Dec, 1 day too late", late: true });
    expect(gapWords("2026-12-26", "2026-12-26").late).toBe(false);
    expect(gapWords("2026-12-26", null).text).toBe("Last cast 26 Dec. No site date set");
  });
  it("saves no override when a drawing goes back to its own group", () => {
    const i = item();
    expect(groupPatch(i, "IPL|250|plain")).toBeNull();
    expect(groupPatch(i, "IPL|250|windows")).toBe("IPL|250|windows");
  });
});

describe("words", () => {
  it("formats days without a locale", () => {
    expect(shortDate("2027-01-05")).toBe("5 Jan");
    expect(dayShort("2026-12-26", TODAY)).toBe("Sat 26");
    expect(dayShort(TODAY, TODAY)).toBe("Today");
  });
  it("keeps every explanation to two short sentences", () => {
    for (const t of Object.values(VIEW_TIPS)) expect(tipTextProblems(t)).toEqual([]);
  });
});
