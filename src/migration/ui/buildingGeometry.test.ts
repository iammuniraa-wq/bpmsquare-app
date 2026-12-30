import { describe, expect, it } from "vitest";
import { VIEW, faces, fillHeights, floorLabel, fraction, hitFace, labelAt, layoutFloors, pinAt, project, solidLabel } from "./buildingGeometry";
import { floorCards } from "./building.fixture";

describe("the building's geometry", () => {
  const placed = layoutFloors(floorCards());
  const by = (id: string) => placed.find((p) => p.floor.id === id)!;

  it("puts one box per floor, bottom up, each standing above the one below", () => {
    expect(placed).toHaveLength(12);
    const order = ["fnd", "gl", "tax", "ar", "pma"].map((id) => by(id).box);
    for (let i = 1; i < order.length; i++) expect(order[i].z).toBeGreaterThanOrEqual(order[i - 1].z + order[i - 1].h);
    expect(by("fnd").box.z).toBe(0);
  });

  it("places the four sub-ledgers side by side on one level without overlap", () => {
    const row = ["ar", "ap", "fa", "cash"].map((id) => by(id).box);
    expect(new Set(row.map((b) => b.z)).size).toBe(1);
    for (let i = 1; i < row.length; i++) expect(row[i].x).toBeGreaterThanOrEqual(row[i - 1].x + row[i - 1].w);
    expect(row[3].x + row[3].w).toBeCloseTo(10, 5);
  });

  it("places Tax, Inventory and People side by side on one level", () => {
    const row = ["tax", "inv", "hr"].map((id) => by(id).box);
    expect(new Set(row.map((b) => b.z)).size).toBe(1);
    for (let i = 1; i < row.length; i++) expect(row[i].x).toBeGreaterThanOrEqual(row[i - 1].x + row[i - 1].w);
  });

  it("places Projects, Approvals and Budgeting side by side on the top level, inside the view", () => {
    const pma = by("pma").box, wf = by("wf").box, budget = by("budget").box;
    expect(pma.z).toBe(budget.z);
    expect(wf.z).toBe(budget.z);
    expect(wf.x).toBeGreaterThanOrEqual(pma.x + pma.w);
    expect(budget.x).toBeGreaterThanOrEqual(wf.x + wf.w);
    expect(budget.x + budget.w).toBeCloseTo(10, 5);
  });

  it("makes the foundation a slab wider than the rest", () => {
    const f = by("fnd").box;
    const g = by("gl").box;
    expect(f.w).toBeGreaterThan(g.w);
    expect(f.x).toBeLessThan(g.x);
  });

  it("copes with a single floor, no floors and an unknown level", () => {
    expect(layoutFloors([])).toEqual([]);
    const one = layoutFloors(floorCards().slice(1, 2));
    expect(one).toHaveLength(1);
    expect(one[0].box.w).toBeGreaterThanOrEqual(10);
    const odd = layoutFloors([{ ...floorCards()[0], level: 9 as never }]);
    expect(odd[0].box.h).toBeGreaterThan(0);
  });

  it("projects a point with the isometric rule and keeps every floor inside the view", () => {
    expect(project(0, 0, 0)).toEqual([320, 322]);
    const [x, y] = project(1, 0, 0);
    expect(x).toBeGreaterThan(320);
    expect(y).toBeGreaterThan(322);
    expect(project(0, 0, 1)[1]).toBeLessThan(322);
    for (const { box } of placed) {
      for (const f of Object.values(faces(box, box.h))) {
        for (const pt of f.split(" ")) {
          const [px, py] = pt.split(",").map(Number);
          expect(px).toBeGreaterThanOrEqual(VIEW.x);
          expect(px).toBeLessThanOrEqual(VIEW.x + VIEW.w);
          expect(py).toBeGreaterThanOrEqual(VIEW.y);
          expect(py).toBeLessThanOrEqual(VIEW.y + VIEW.h);
        }
      }
    }
  });

  it("draws three faces of four points, and a filled layer lower than the whole box", () => {
    const b = by("gl").box;
    const all = faces(b, b.h);
    for (const f of Object.values(all)) expect(f.split(" ")).toHaveLength(4);
    const half = faces(b, b.h / 2);
    expect(Number(half.top.split(" ")[0].split(",")[1])).toBeGreaterThan(Number(all.top.split(" ")[0].split(",")[1]));
  });

  it("fills from the share of items, never past the box and never below the ready layer", () => {
    expect(fraction(0, 0)).toBe(0);
    expect(fraction(5, 0)).toBe(0);
    expect(fraction(50, 10)).toBe(1);
    expect(fillHeights({ total: 10, ready: 5, loaded: 0 }, 2)).toEqual({ ready: 1, loaded: 0 });
    expect(fillHeights({ total: 10, ready: 2, loaded: 6 }, 2).ready).toBeCloseTo(1.2, 5);
    expect(fillHeights({ total: 0, ready: 0, loaded: 0 }, 2)).toEqual({ ready: 0, loaded: 0 });
  });

  it("writes a floor's state in words, for every case", () => {
    const f = floorCards()[1];
    expect(floorLabel({ ...f, ready: 20, open: 0, state: "filling" })).toBe("General ledger: 20 of 46 ready");
    expect(floorLabel({ ...f, ready: 20, open: 2, state: "filling" })).toBe("General ledger: 20 of 46 ready, 2 for you");
    expect(floorLabel({ ...f, ready: 46, loaded: 46, state: "loaded" })).toBe("General ledger: in D365");
    expect(floorLabel({ ...f, available: false })).toBe("General ledger: not available yet");
    expect(floorLabel({ ...f, state: "refused" })).toContain("D365 refused");
    expect(floorLabel({ ...f, loaded: 10, state: "loading" })).toBe("General ledger: loading, 10 of 46 in D365");
  });

  it("switches the label to light text over a floor that is at least half in D365", () => {
    expect(solidLabel({ loaded: 5, total: 10 })).toBe(true);
    expect(solidLabel({ loaded: 4, total: 10 })).toBe(false);
    expect(solidLabel({ loaded: 0, total: 0 })).toBe(false);
  });

  it("gives every floor a button whose middle is that floor and no other, so a press aimed at the button opens its own floor", () => {
    const pts = (f: string) => f.split(" ").map((p) => p.split(",").map(Number) as [number, number]);
    const inside = ([x, y]: [number, number], poly: [number, number][]) => {
      let c = false;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const [xi, yi] = poly[i], [xj, yj] = poly[j];
        if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
      }
      return c;
    };
    const hits = placed.map((p) => ({ id: p.floor.id, poly: pts(hitFace(p.box)) }));
    for (const h of hits) {
      const xs = h.poly.map((p) => p[0]), ys = h.poly.map((p) => p[1]);
      const mid: [number, number] = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
      expect(hits.filter((o) => inside(mid, o.poly)).map((o) => o.id)).toEqual([h.id]);
    }
  });

  it("puts the name and the pin on the front face", () => {
    const b = by("ar").box;
    expect(labelAt(b).transform).toMatch(/^matrix\(/);
    const [px, py] = pinAt(b);
    expect(Number.isFinite(px) && Number.isFinite(py)).toBe(true);
  });
});
