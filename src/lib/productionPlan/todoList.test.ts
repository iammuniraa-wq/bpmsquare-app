import { describe, expect, it } from "vitest";
import { item } from "./testkit";
import { m3, slabGroups, sortTodo } from "./todoList";
import type { PlanItem } from "./types";

const it4: PlanItem[] = [
  item({ id: "a", sku: "IPL-10", project_name: "Block B", volume_m3: 2, need_by: "2027-01-20" }),
  item({ id: "b", sku: "IPL-2", project_name: "Block A", volume_m3: 6.5, need_by: null }),
  item({ id: "c", sku: "IPL-3", project_name: "Block B", volume_m3: null, need_by: "2027-01-05" }),
  item({ id: "d", sku: "IPL-1", project_name: "Block A", volume_m3: 9, need_by: "2026-12-30", lock: "Draft drawing" }),
];
const ids = (l: PlanItem[]) => l.map((i) => i.id).join("");

describe("the order of the pieces to plan", () => {
  it("site date first, pieces with no date after, locked ones last", () => expect(ids(sortTodo(it4, "site_date"))).toBe("cabd"));
  it("biggest volume first, an unknown volume after every known one, locked ones last", () => expect(ids(sortTodo(it4, "volume"))).toBe("bacd"));
  it("by project, inside it by site date, locked ones last", () => expect(ids(sortTodo(it4, "project"))).toBe("bcad"));
  it("leaves the list it was given alone, and reads numbers in codes as numbers", () => {
    const l = [item({ id: "x", sku: "IPL-10" }), item({ id: "y", sku: "IPL-9" })];
    expect(ids(sortTodo(l, "site_date"))).toBe("yx");
    expect(ids(l)).toBe("xy");
  });
});

describe("the volume in words", () => {
  it("rounds, keeps small slabs readable and says nothing when it is not known", () => {
    expect([m3(3), m3(12.345), m3(0.456), m3(null), m3(0)]).toEqual(["3 m³", "12.3 m³", "0.46 m³", null, null]);
  });
});

describe("slabs that can share a line", () => {
  const slab = (id: string, t: number | null, s: number | null, v: number | null, remaining = 2) =>
    item({ id, sku: id, board: "hollow_core", remaining, volume_m3: v, shape: { width_mm: 6000, height_mm: 1200, thickness_mm: t, openings: null, strands: s } });
  it("one group per thickness and strand pattern, with its slabs, metres and volume", () => {
    const g = slabGroups([slab("h1", 200, 9, 1.2), slab("h2", 150, 7, 0.8), slab("h3", 200, 9, 1, 3), slab("h4", 200, 7, 1)]);
    expect(g.map((x) => [x.thickness, x.strands, x.slabs, x.metres, x.volume_m3])).toEqual([[150, 7, 2, 12, 1.6], [200, 7, 2, 12, 2], [200, 9, 5, 30, 5.4]]);
  });
  it("gives no volume for a group with one unknown, and keeps the order of the rows", () => {
    const [g] = slabGroups([slab("h9", null, null, 1), slab("h1", null, null, null)]);
    expect(g).toMatchObject({ thickness: null, strands: null, volume_m3: null });
    expect(ids(g.items)).toBe("h9h1");
  });
});
