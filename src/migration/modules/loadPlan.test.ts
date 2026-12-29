import { describe, expect, it } from "vitest";
import { holdsFloors, loadPlan, mayLoad, type LoadItem } from "./loadPlan";

const it_ = (id: string, floor: LoadItem["floor"], order: number, o: Partial<LoadItem> = {}): LoadItem => ({ id, floor, state: "ready", how: "odata", order, after: [], reconcile: false, ...o });

describe("loadPlan", () => {
  it("goes floor by floor, then by definition order", () => {
    const p = loadPlan([it_("ar:a", "ar", 0), it_("gl:b", "gl", 1), it_("gl:a", "gl", 0), it_("gl:c", "fnd", 5)]);
    expect(p.map((s) => s.id)).toEqual(["gl:c", "gl:a", "gl:b", "ar:a"]);
  });
  it("respects after inside a floor", () => {
    const p = loadPlan([it_("gl:a", "gl", 0, { after: ["gl:b"] }), it_("gl:b", "gl", 1)]);
    expect(p.map((s) => s.id)).toEqual(["gl:b", "gl:a"]);
  });
  it("leaves out what is not loadable and ignores after on items not in the plan", () => {
    const p = loadPlan([it_("gl:a", "gl", 0, { after: ["gl:z"] }), it_("gl:h", "gl", 1, { state: "hand" }), it_("gl:o", "gl", 2, { state: "off" }), it_("gl:s", "gl", 3, { state: "shared" })]);
    expect(p.map((s) => s.id)).toEqual(["gl:a"]);
  });
  it("loads nothing above an item that is not ready", () => {
    expect(mayLoad([{ state: "ready" }, { state: "asks" }])).toBe(false);
    expect(mayLoad([{ state: "ready" }, { state: "hand" }, { state: "off" }, { state: "loaded" }])).toBe(true);
    expect(mayLoad([{ state: "loaded" }])).toBe(false);
  });
});

describe("holdsFloors", () => {
  it("holds a load of a floor for a card of that floor, not for a card of another floor", () => {
    expect(holdsFloors({ floor: "inv", counts: { inv: 3 } }, ["inv", "hr"])).toBe(true);
    expect(holdsFloors({ floor: "gl", counts: { gl: 1 } }, ["inv", "hr"])).toBe(false);
  });
  it("holds it for a card of the whole building only when that card settles items on a chosen floor", () => {
    expect(holdsFloors({ floor: null, counts: {} }, ["inv", "hr"])).toBe(false);
    expect(holdsFloors({ floor: null, counts: { gl: 4, ar: 2 } }, ["inv", "hr"])).toBe(false);
    expect(holdsFloors({ floor: null, counts: { inv: 0 } }, ["inv"])).toBe(false);
    expect(holdsFloors({ floor: null, counts: { gl: 1, inv: 2 } }, ["inv"])).toBe(true);
  });
});
