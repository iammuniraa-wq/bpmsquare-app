import { describe, expect, it } from "vitest";
import type { Effect } from "./cardTypes";
import { compareToTarget, writesOf } from "./compare";
import { cutAtWord, emptyEvidence, planOf, retarget, type EntityStep, type PlanInput } from "./plan";
import type { EntityField } from "./types";

const fields: EntityField[] = [
  { name: "Code", label: "Code", type: "text", key: true, required: true },
  { name: "Name", label: "Name", type: "text", max: 10 },
  { name: "Series", label: "Series", type: "text" },
];
const step = (entity: Record<string, unknown> = {}): EntityStep => ({ id: "x", kind: "entity", label: "X", group: "g", entity: { name: "X", ...entity } }) as unknown as EntityStep;
const base = (over: Partial<PlanInput> = {}, ev: Partial<ReturnType<typeof emptyEvidence>> = {}): PlanInput => ({
  item: "m:x", step: step(), fields, scope: "co", company: "NEW1", sourceCompany: "SRC", evidence: { ...emptyEvidence(), ...ev }, effects: [], ...over,
});
const src = [{ Code: "A", Name: "One", Series: "SRC-1" }, { Code: "B", Name: "Two", Series: "SRC" }];

describe("planOf", () => {
  it("takes the source rows for the target company", () => {
    const p = planOf(base({}, { source: src }));
    expect(p.source).toBe("d365");
    expect(p.rows.map((r) => r.dataAreaId)).toEqual(["NEW1", "NEW1"]);
  });
  it("fills in the order d365, doc, file; silent sources do not count", () => {
    const doc = [{ Code: "A", Name: "One", Series: "" }];
    expect(planOf(base({}, { doc })).source).toBe("doc");
    expect(planOf(base({}, { doc, file: doc })).source).toBe("doc");
    expect(planOf(base({}, { source: [] })).source).toBeNull();
  });
  it("does not use the standard set before it is adopted", () => {
    const standard = [{ Code: "S", Name: "Std", Series: "" }];
    expect(planOf(base({}, { standard })).source).toBeNull();
    const adopt: Effect = { do: "adopt", items: ["m:x"], source: "standard" };
    expect(planOf(base({ effects: [adopt] }, { standard })).source).toBe("standard");
  });
  it("asks when two sources differ, and a decision picks one", () => {
    const doc = [{ Code: "Q", Name: "Other", Series: "" }];
    const p = planOf(base({}, { source: src, doc }));
    expect(p.source).toBeNull();
    expect(p.disagree).toEqual(["d365", "doc"]);
    const pick: Effect = { do: "adopt", items: ["m:x"], source: "doc" };
    expect(planOf(base({ effects: [pick] }, { source: src, doc })).source).toBe("doc");
  });
  it("rewrites per-company fields or says why it cannot", () => {
    const s = step({ perCompany: ["Series"] });
    const p = planOf(base({ step: s }, { source: src }));
    expect(p.rows[0].Series).toBe("NEW1-1");
    expect(p.rows[1].Series).toBe("NEW1");
    const other = planOf(base({ step: s }, { source: [{ Code: "A", Name: "One", Series: "ZZZ" }] }));
    expect(other.problems.some((x) => x.kind === "per_company")).toBe(true);
  });
  it("keeps one record for shape one", () => {
    const p = planOf(base({ step: step({ shape: "one" }) }, { source: src }));
    expect(p.rows).toHaveLength(1);
  });
  it("replays decisions, and dropping one gives the earlier plan", () => {
    const long = [{ Code: "A", Name: "A very long name indeed", Series: "" }];
    const before = planOf(base({}, { source: long }));
    expect(before.problems.map((x) => x.kind)).toEqual(["long"]);
    const cut: Effect = { do: "set", item: "m:x", keys: "all", field: "Name", value: { cut: 10 } };
    const after = planOf(base({ effects: [cut] }, { source: long }));
    expect(after.rows[0].Name).toBe("A very");
    expect(after.problems).toEqual([]);
    expect(planOf(base({ effects: [] }, { source: long }))).toEqual(before);
    const skip: Effect = { do: "skip", item: "m:x", keys: ["A"] };
    expect(planOf(base({ effects: [skip] }, { source: long })).rows).toEqual([]);
  });
  it("flags empty required fields and duplicates", () => {
    const p = planOf(base({}, { source: [{ Code: "", Name: "x", Series: "" }, { Code: "D", Name: "", Series: "" }, { Code: "d", Name: "", Series: "" }] }));
    expect(p.problems.map((x) => x.kind).sort()).toEqual(["duplicate", "empty"]);
  });
});

describe("records that belong to a record of another item", () => {
  const banks = [{ Code: "B1", Owner: "C1" }, { Code: "B2", Owner: "C2" }];
  const s = step({ keys: ["Code"], follows: { field: "Owner", item: "ar:cust" } });
  const f: EntityField[] = [{ name: "Code", label: "Code", type: "text", key: true }, { name: "Owner", label: "Owner", type: "text" }];
  const run = (effects: PlanInput["effects"], known: PlanInput["known"] = () => new Set(["c1"])): string[] =>
    planOf(base({ step: s, fields: f, effects, known }, { source: banks })).rows.map((r) => String(r.Code));
  it("go only where the owner goes once the owners are divided or left out", () => {
    expect(run([{ do: "assign", item: "ar:cust", by: { field: "Region", map: { a: ["NEW1"], b: ["NEW2"] } } }])).toEqual(["B1"]);
    expect(run([{ do: "skip", item: "ar:cust", keys: ["C2"] }])).toEqual(["B1"]);
  });
  it("all stay without such a decision, or while the owners are not known", () => {
    expect(run([{ do: "assign", item: "ar:cust", by: "all" }])).toEqual(["B1", "B2"]);
    expect(run([{ do: "skip", item: "ar:cust", keys: ["C2"] }], () => null)).toEqual(["B1", "B2"]);
  });
});

describe("helpers", () => {
  it("cuts at a whole word", () => expect(cutAtWord("alpha beta gamma", 12)).toBe("alpha beta"));
  it("retargets a prefix or a whole word", () => {
    expect(retarget("SRC-1", "SRC", "NEW1")).toBe("NEW1-1");
    expect(retarget("SRCX", "SRC", "NEW1")).toBe("NEW1X");
    expect(retarget("XSRC", "SRC", "NEW1")).toBeNull();
  });
});

describe("a list D365 makes itself", () => {
  const c = compareToTarget([{ Code: "A", Name: "One" }, { Code: "B", Name: "Two" }], [{ Code: "A", Name: "Old" }], ["Code"], ["Name"]);
  it("is update only: it never inserts", () => {
    const w = writesOf(c, () => "plan", { updateOnly: true });
    expect(w.insert).toEqual([]);
    expect(w.update.map((u) => u.key)).toEqual(["A"]);
    expect(writesOf(c, () => "plan").insert).toHaveLength(1);
  });
});
