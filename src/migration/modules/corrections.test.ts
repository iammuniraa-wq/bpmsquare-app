import { describe, expect, it } from "vitest";
import type { FieldRule, SourceRow } from "../contract";
import { applyFix, filterIssues, kindsOf } from "./corrections";
import { mapAndCheck } from "./entity";
import type { EntityField } from "./types";

const fields: EntityField[] = [
  { name: "Code", label: "Code", type: "text", required: true, key: true, max: 5 },
  { name: "Days", label: "Days", type: "number" },
  { name: "Name", label: "Name", type: "text", required: true },
];
const rules: FieldRule[] = [{ field: "Code", source: "C", rule: "as_is" }, { field: "Days", source: "D", rule: "as_is" }, { field: "Name", source: null, rule: "fixed", fixed: "x" }];
const rows: SourceRow[] = [
  { C: "A1", D: "30" }, { C: "TOOLONG", D: "abc" }, { C: "", D: "10" }, { C: "A1", D: "x30" }, { C: "B2", D: "x30" },
];

describe("what D365 would refuse", () => {
  const r = mapAndCheck(fields, rules, rows);
  it("lists each reason with its row, field and the value", () => {
    expect(r.issues.map((i) => [i.row, i.field, i.kind])).toEqual([[1, "Code", "long"], [1, "Days", "type"], [2, "Code", "empty"], [3, "Days", "type"], [3, "Code", "duplicate"], [4, "Days", "type"]]);
    expect(r.issues[1].value).toBe("abc");
    expect(r.problems).toBe(4);
    expect(r.ready).toBe(1);
  });
  it("filters by field and by kind, and counts rows per kind", () => {
    expect(filterIssues(r.issues, { field: "Days" })).toHaveLength(3);
    expect(filterIssues(r.issues, { kind: "empty" })).toHaveLength(1);
    expect(kindsOf(r.issues)).toEqual([{ kind: "long", rows: 1 }, { kind: "type", rows: 3 }, { kind: "empty", rows: 1 }, { kind: "duplicate", rows: 1 }]);
  });
});

describe("fixing in the client's own file", () => {
  const { issues } = mapAndCheck(fields, rules, rows);
  it("fixes one row, in the column the field is taken from, and leaves the others", () => {
    const f = applyFix(rows, rules, issues, { field: "Days", to: "30", row: 1 });
    expect(f).toMatchObject({ changed: 1 });
    if ("rows" in f) {
      expect(f.rows[1].D).toBe("30");
      expect(f.rows[3].D).toBe("x30");
      expect(rows[1].D).toBe("abc");
      expect(mapAndCheck(fields, rules, f.rows).issues.some((i) => i.row === 1 && i.field === "Days")).toBe(false);
    }
  });
  it("fixes every row that carries the same wrong value", () => {
    const f = applyFix(rows, rules, issues, { field: "Days", to: "30", from: "x30" });
    expect(f).toMatchObject({ changed: 2 });
    if ("rows" in f) expect(f.rows.map((r) => r.D)).toEqual(["30", "abc", "10", "30", "30"]);
  });
  it("refuses a row without a problem, a value that is not from a column, and a fix that matches nothing", () => {
    expect(applyFix(rows, rules, issues, { field: "Days", to: "1", row: 0 })).toHaveProperty("error");
    expect(applyFix(rows, rules, issues, { field: "Name", to: "y", row: 0 })).toEqual({ error: expect.stringContaining("Change the mapping") });
    expect(applyFix(rows, rules, issues, { field: "Days", to: "1", from: "nothing like it" })).toHaveProperty("error");
  });
});
