import { describe, expect, it } from "vitest";
import { TIPS } from "../ui/tips";
import { assistItems, evaluate, type AssistInput } from "./assist";
import { MODULES } from "./defs";

const at = "2026-12-26T00:00:00Z";
const run = (over: Partial<AssistInput>) => evaluate({ assist: {}, at, source: [{ K: "a" }], targets: [{ code: "NEW1", rows: [] }], ...over });

describe("the check of an assisted item", () => {
  it("rows: every new company has at least one", () => {
    const assist = { check: { kind: "rows" as const } };
    expect(run({ assist, targets: [{ code: "NEW1", rows: [{ K: "a" }] }] }).ok).toBe(true);
    expect(run({ assist, targets: [{ code: "NEW1", rows: [{ K: "a" }] }, { code: "NEW2", rows: [] }] })).toMatchObject({ ok: false, missing: ["NEW2"] });
  });
  it("zero: the source list is empty", () => {
    const assist = { check: { kind: "zero" as const } };
    expect(run({ assist, source: [] }).ok).toBe(true);
    expect(run({ assist }).ok).toBe(false);
    expect(run({ assist, source: null }).ok).toBeNull();
  });
  it("match: every source row has its partner, keys kept to twenty", () => {
    const assist = { check: { kind: "match" as const, on: ["K"] } };
    expect(run({ assist, targets: [{ code: "NEW1", rows: [{ K: "A" }] }] }).ok).toBe(true);
    const many = Array.from({ length: 30 }, (_, i) => ({ K: `k${i}` }));
    expect(run({ assist, source: many }).missing).toHaveLength(20);
    expect(run({ assist, source: [] }).ok).toBeNull();
    expect(run({ assist: { check: { kind: "match", on: ["Name"] } } }).ok).toBeNull();
    expect(run({ assist, oneList: true }).ok).toBeNull();
  });
  it("refs: every record of the other item has a row", () => {
    const assist = { check: { kind: "refs" as const, item: "pma:prj", field: "ProjectId" } };
    const refs = { field: "ProjectID", companies: [{ code: "NEW1", rows: [{ ProjectID: "P1" }, { ProjectID: "P2" }] }] };
    expect(run({ assist, refs, targets: [{ code: "NEW1", rows: [{ ProjectId: "p1" }] }] })).toMatchObject({ ok: false, missing: ["NEW1 · P2"] });
    expect(run({ assist, refs, targets: [{ code: "NEW1", rows: [{ ProjectId: "P1" }, { ProjectId: "P2" }] }] }).ok).toBe(true);
    expect(run({ assist, refs: { field: "ProjectID", companies: [{ code: "NEW1", rows: [] }] } }).ok).toBeNull();
  });
  it("never proves anything with names that were not read from a live system", () => {
    const assist = { read: { set: "S", verified: false as const }, check: { kind: "zero" as const } };
    expect(run({ assist, source: [] }).ok).toBeNull();
    expect(run({ assist }).ok).toBeNull();
  });
});

describe("the explanations of the assisted items", () => {
  it("all exist", () => {
    for (const m of MODULES) for (const a of assistItems(m)) if (a.assist.why) expect(TIPS, `${m.id}:${a.item}`).toHaveProperty(a.assist.why);
  });
});

describe("zero check by count", () => {
  it("a counted source wins over unread rows", () => {
    const assist = { check: { kind: "zero" as const } };
    expect(evaluate({ assist, at: "t", source: null, sourceCount: 5753, targets: [] })).toMatchObject({ ok: false, source: 5753 });
    expect(evaluate({ assist, at: "t", source: null, sourceCount: 0, targets: [] })).toMatchObject({ ok: true, source: 0 });
    expect(evaluate({ assist, at: "t", source: null, sourceCount: null, targets: [] }).ok).toBeNull();
  });
});
