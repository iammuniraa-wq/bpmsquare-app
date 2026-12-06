import { describe, expect, it } from "vitest";
import { classify, dedupeByCode, diffBom, missingComponents, sameRoute, summariseByType } from "./plan";
import type { ItemSpec } from "./types";

const spec = (over: Partial<ItemSpec> = {}): ItemSpec => ({
  sku: "A-1", name: "A-1", category: "Precast", uom: "Pcs", type_code: "IPL", pieces: 2, lines: [], left_out: [], route: [], ...over,
});
const line = (component_id: string, qty: number, scrap_pct = 0, uom = "t") => ({ component_id, qty, uom, scrap_pct, sort_order: 0 });

describe("one element number is one item", () => {
  it("keeps the first row of a number and counts repeats and rows without a number", () => {
    const r = dedupeByCode([{ element_code: "A" }, { element_code: " A " }, { element_code: null }, { element_code: "" }, { element_code: "B" }]);
    expect(r.rows.map((x) => x.element_code)).toEqual(["A", "B"]);
    expect(r.duplicates).toBe(1);
    expect(r.noCode).toBe(2);
  });
});

describe("what changes in a bill of materials", () => {
  const have = [{ id: "l1", component_id: "c1", qty: 1.5, uom: "t", scrap_pct: 0 }, { id: "l2", component_id: "c2", qty: 2, uom: "t", scrap_pct: 0 }];
  it("is nothing when the lines already match, so a second run writes nothing", () => {
    const d = diffBom(have, [line("c1", 1.5), line("c2", 2)]);
    expect(d).toMatchObject({ insert: [], update: [], remove: [], same: 2 });
  });
  it("adds, changes and removes only what differs", () => {
    const d = diffBom(have, [line("c1", 1.6), line("c3", 4)]);
    expect(d.insert.map((x) => x.component_id)).toEqual(["c3"]);
    expect(d.update.map((x) => x.id)).toEqual(["l1"]);
    expect(d.remove).toEqual(["l2"]);
  });
  it("ignores a rounding difference below the fourth decimal", () => {
    expect(diffBom(have, [line("c1", 1.500001), line("c2", 2)]).update).toEqual([]);
  });
});

describe("create, update, unchanged", () => {
  const none = { insert: [], update: [], remove: [], same: 0 };
  const same = { name: "A-1", category: "Precast", uom: "Pcs" };
  it("creates when no product has the number", () => expect(classify(spec(), null, none, false)).toBe("create"));
  it("leaves it alone when header, lines and route match", () => expect(classify(spec(), same, none, false)).toBe("unchanged"));
  it("updates when the item group differs, a line differs or the route differs", () => {
    expect(classify(spec(), { ...same, category: "Other" }, none, false)).toBe("update");
    expect(classify(spec(), same, { ...none, insert: [line("c", 1)] }, false)).toBe("update");
    expect(classify(spec(), same, none, true)).toBe("update");
  });
});

describe("routes", () => {
  const r = [{ name: "PC Form", hours: 54.2, route_group: "RT", resource_group: null }];
  it("compares by content", () => {
    expect(sameRoute(r, [{ ...r[0] }])).toBe(true);
    expect(sameRoute(undefined, r)).toBe(false);
    expect(sameRoute(r, [{ ...r[0], hours: 50 }])).toBe(false);
  });
});

describe("summaries", () => {
  it("groups by type and averages hours per piece", () => {
    const rows = [
      { spec: spec({ sku: "1", route: [{ name: "x", hours: 10, route_group: null, resource_group: null }] }), action: "create" as const },
      { spec: spec({ sku: "2", route: [{ name: "x", hours: 20, route_group: null, resource_group: null }] }), action: "unchanged" as const },
      { spec: spec({ sku: "3", type_code: null }), action: "update" as const },
    ];
    const s = summariseByType(rows);
    expect(s[0]).toMatchObject({ type_code: "IPL", elements: 2, pieces: 4, hours_per_piece: 15, create: 1, unchanged: 1 });
    expect(s[1]).toMatchObject({ type_code: "-", update: 1 });
  });

  it("counts a missing component once per element, naming those that need a code and those not in BPMSquare", () => {
    const lo = { label: "Black spacer", sku: "", qty: 5, uom: "Pcs", reason: "Needs an item code from the client", kind: "needs_code" as const };
    const m = missingComponents([
      { spec: spec({ left_out: [lo] }), not_in_bpm: ["0101"] },
      { spec: spec({ left_out: [lo] }), not_in_bpm: [] },
    ]);
    expect(m.find((x) => x.kind === "needs_code")).toMatchObject({ label: "Black spacer", elements: 2 });
    expect(m.find((x) => x.kind === "not_in_bpm")).toMatchObject({ sku: "0101", elements: 1 });
  });
});
