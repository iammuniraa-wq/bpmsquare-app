import { describe, expect, it } from "vitest";
import { compareOne, compareToTarget, oneWrite, writesOf } from "./compare";

const plan = [{ Code: "A", Name: "One" }, { Code: "B", Name: "Two" }, { Code: "C", Name: "Three" }];
const there = [{ Code: "A", Name: "One" }, { Code: "B", Name: "Other" }, { Code: "Z", Name: "Only there" }];

describe("compareToTarget", () => {
  const c = compareToTarget(plan, there, ["Code"], ["Name"]);
  it("finds the four states", () => {
    expect(c.rows.map((r) => r.state)).toEqual(["same", "differs", "new"]);
    expect(c.counts).toEqual({ new: 1, same: 1, differs: 1, extra: 1 });
    expect(c.extra).toEqual(["Z"]);
  });
  it("never writes an extra record", () => {
    const w = writesOf(c, () => "plan");
    expect(w.insert.map((r) => r.Code)).toEqual(["C"]);
    expect(w.update.map((u) => u.key)).toEqual(["B"]);
    expect([...w.insert, ...w.update.map((u) => u.row)].some((r) => r.Code === "Z")).toBe(false);
  });
  it("keeps what the target has by default", () => expect(writesOf(c).update).toEqual([]));
});

describe("compareOne", () => {
  it("fills only empty fields and flags differing ones", () => {
    const r = compareOne({ A: "1", B: "2", C: "3" }, { A: "1", B: "", C: "x" }, ["A", "B", "C"]);
    expect(r).toEqual({ state: "differs", fill: ["B"], differs: ["C"] });
    expect(oneWrite({ A: "1", B: "2", C: "3" }, r, { fill: true, keep: "d365" })).toEqual({ B: "2" });
    expect(oneWrite({ A: "1", B: "2", C: "3" }, r, { fill: true, keep: "plan" })).toEqual({ B: "2", C: "3" });
  });
  it("says new when the target has none", () => expect(compareOne({ A: "1" }, null, ["A"]).state).toBe("new"));
});
