import { describe, expect, it } from "vitest";
import type { PlanBuilding } from "@/lib/productionPlan/planners";
import { item } from "@/lib/productionPlan/testkit";
import type { PlanItem, Suggestion } from "@/lib/productionPlan/types";
import { buildFacade, pieceStates } from "./facade";

const building = (items: PlanItem[]): PlanBuilding => ({
  projectId: "p1", building: "B2", label: "Block B2", sides: [...new Set(items.map((i) => i.side).filter((s): s is string => !!s))], items,
  pieces: items.reduce((s, i) => s + i.pieces, 0),
});
const mk = (id: string, side: string | null, level: string | null, pieces: number, w = 4000, h = 3000): PlanItem =>
  item({ id, sku: id, side, level, pieces, states: ".".repeat(pieces), shape: { width_mm: w, height_mm: h, thickness_mm: 200, openings: null, strands: null } });

describe("buildFacade", () => {
  it("puts one to four sides on the faces, the others left open", () => {
    const f = buildFacade(building([mk("a", "Elevation 1", "1", 2), mk("b", "Elevation 3", "1", 2)]));
    expect(f.faces.map((x) => x.panels.length)).toEqual([2, 0, 2, 0]);
    expect(f.faces.map((x) => x.side)).toEqual(["Elevation 1", null, "Elevation 3", null]);
    expect(f.sideFace).toEqual({ "Elevation 1": 0, "Elevation 3": 2 });
    expect(f.assumed).toBe(false);
  });

  it("keeps the order of names that are not numbered", () => {
    const f = buildFacade(building([mk("a", "North", "1", 1), mk("b", "East", "1", 1), mk("c", "South", "1", 1)]));
    expect(f.sideFace).toEqual({ East: 0, North: 1, South: 2 });
  });

  it("draws the first four sides by number and names the rest", () => {
    const sides = ["S1", "S2", "S3", "S4", "S5", "S6"];
    const f = buildFacade(building(sides.map((s) => mk(s, s, "1", 1))));
    expect(Object.keys(f.sideFace)).toEqual(["S1", "S2", "S3", "S4"]);
    expect(f.extra).toEqual(["S5", "S6"]);
    expect(f.hidden).toBe(2);
    expect(f.shown).toBe(4);
  });

  it("makes levels the rows, lowest first by natural order, as tall as their tallest piece", () => {
    const f = buildFacade(building([mk("a", "Elevation 1", "10", 1, 4000, 3200), mk("b", "Elevation 1", "2", 1, 4000, 3500), mk("c", "Elevation 1", "1", 1, 4000, 3000)]));
    expect(f.rows.map((r) => r.level)).toEqual(["1", "2", "10"]);
    expect(f.rows.map((r) => r.h)).toEqual([3, 3.5, 3.2]);
    expect(f.rows.map((r) => r.y)).toEqual([0, 3, 6.5]);
    expect(f.height).toBeCloseTo(9.7);
  });

  it("lays pieces left to right with their true widths and repeats an item's pieces", () => {
    const f = buildFacade(building([mk("a", "Elevation 1", "1", 3, 2000), mk("b", "Elevation 1", "1", 1, 5000)]));
    const p = f.faces[0].panels;
    expect(p.map((x) => [x.itemId, x.pieceNo])).toEqual([["a", 1], ["a", 2], ["a", 3], ["b", 1]]);
    const total = 11;
    expect(f.faces[0].length).toBeCloseTo(total);
    expect(p[3].x).toBeCloseTo(6);
    expect(p[3].w).toBeCloseTo(5);
  });

  it("gives opposite sides the same length by scaling the shorter one", () => {
    const f = buildFacade(building([mk("a", "Elevation 1", "1", 5, 4000), mk("b", "Elevation 3", "1", 2, 4000), mk("c", "Elevation 2", "1", 2, 4000)]));
    expect(f.faces[0].length).toBe(f.faces[2].length);
    expect(f.lengthA).toBeCloseTo(20);
    const last = f.faces[2].panels[1];
    expect(last.x + last.w).toBeCloseTo(20);
    expect(f.lengthB).toBeCloseTo(8);
  });

  it("sends items without a side inside, drawn only with an outer shell", () => {
    const withShell = buildFacade(building([mk("a", "Elevation 1", "1", 2), mk("w", null, "1", 2)]));
    expect(withShell.inner.items.map((i) => i.id)).toEqual(["w"]);
    expect(withShell.showInner).toBe(true);
    expect(withShell.faces.flatMap((x) => x.panels).some((p) => p.itemId === "w")).toBe(false);
    const alone = buildFacade(building([mk("w", null, "1", 2)]));
    expect(alone.assumed).toBe(true);
    expect(alone.showInner).toBe(false);
  });

  it("spreads the pieces over four faces when no item has a side, and says it was assumed", () => {
    const f = buildFacade(building([mk("a", null, "1", 8), mk("b", null, "1", 4)]));
    expect(f.assumed).toBe(true);
    expect(f.faces.map((x) => x.panels.length)).toEqual([3, 3, 3, 3]);
    expect(f.faces.every((x) => x.side === null)).toBe(true);
  });

  it("wraps a building with no levels into a few rows", () => {
    const f = buildFacade(building([mk("a", "Elevation 1", null, 30, 3000)]));
    expect(f.rows.length).toBeGreaterThan(1);
    expect(f.rows.length).toBeLessThanOrEqual(5);
    expect(f.shown).toBe(30);
  });

  it("marks a piece with no size as not known and still gives it a place", () => {
    const f = buildFacade(building([item({ id: "z", sku: "z", side: "Elevation 1", level: "1", pieces: 1, states: ".", shape: { width_mm: null, height_mm: null, thickness_mm: null, openings: null, strands: null } })]));
    const [p] = f.faces[0].panels;
    expect(p.known).toBe(false);
    expect(p.w).toBeGreaterThan(0);
    expect(p.wMm).toBeNull();
  });

  it("caps the panels and counts what it left out", () => {
    const f = buildFacade(building([mk("a", "Elevation 1", "1", 50)]), { cap: 20 });
    expect(f.shown).toBe(20);
    expect(f.hidden).toBe(30);
  });
});

describe("pieceStates", () => {
  const sug = (key: string, id: string, entry?: string): Suggestion => ({ key, element_item_id: id, mould_id: "m", plan_date: "2026-12-22", group: "g", group_label: "g", why: "", ...(entry ? { entry_id: entry } : {}) });
  it("reads one letter per piece", () => {
    const i = item({ id: "i", pieces: 5, states: "crpx." });
    expect(pieceStates(i, []).map((s) => s.state)).toEqual(["cast", "released", "planned", "repair", "none"]);
  });
  it("turns the first not-planned pieces into suggestions, one for each suggestion", () => {
    const i = item({ id: "i", pieces: 5, states: "c.p.." });
    const s = pieceStates(i, [sug("k1", "i"), sug("k2", "i"), sug("k3", "other")]);
    expect(s.map((x) => x.state)).toEqual(["cast", "suggested", "planned", "suggested", "none"]);
    expect(s[1].suggestionKey).toBe("k1");
    expect(s[3].suggestionKey).toBe("k2");
  });
  it("does not count a suggestion that only moves a piece", () => {
    const i = item({ id: "i", pieces: 2, states: "p." });
    expect(pieceStates(i, [sug("k", "i", "e1")]).map((x) => x.state)).toEqual(["planned", "none"]);
  });
});
