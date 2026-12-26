import { describe, expect, it } from "vitest";
import { cleanTargets, hasCompanyOf, isShared, scopeOf, pushCompanies, sharedWarning, sortItems, startAs, targetProblem } from "./copy";

const T = (code: string, name = "Co", currency = "SAR") => ({ code, name, currency });

describe("where a record lives decides what a copy does", () => {
  it("D365's own answer wins over the hint, and the hint is used where D365 was not read", () => {
    expect(isShared({ company: false }, false)).toBe(true);
    expect(isShared({ company: true }, true)).toBe(false);
    expect(isShared({ company: null }, true)).toBe(true);
    expect(isShared(null, undefined)).toBe(false);
  });
});

describe("the new companies", () => {
  it("accepts the split in the PCBS case: one SAR company into two", () => {
    expect(targetProblem([T("PCBC", "PCBS Contracting"), T("PCBT", "PCBS Trading")], "fo", "PCBS")).toBeNull();
  });
  it("says what is wrong, one thing at a time", () => {
    expect(targetProblem([], "fo", null)).toMatch(/at least one/);
    expect(targetProblem([T("")], "fo", null)).toMatch(/code/);
    expect(targetProblem([T("PCBSX")], "fo", null)).toMatch(/at most 4/);
    expect(targetProblem([T("PCBS")], "fo", "pcbs")).toMatch(/being copied/);
    expect(targetProblem([T("A"), T("a")], "fo", null)).toMatch(/twice/);
    expect(targetProblem([T("A", " ")], "fo", null)).toMatch(/name/);
    expect(targetProblem([T("A", "A", "SA")], "fo", null)).toMatch(/three letters/);
    expect(targetProblem(Array.from({ length: 7 }, (_, i) => T(`C${i}`)), "fo", null)).toMatch(/at most 6/);
    expect(targetProblem([T("PCBSX")], "bc", null)).toBeNull();
  });
  it("tidies codes and currencies", () => {
    expect(cleanTargets([T(" pcbc ", " A ", "sar")])).toEqual([{ code: "PCBC", name: "A", currency: "SAR" }]);
  });
  it("pushes company by company in the order they were named", () => {
    expect(pushCompanies([T("PCBC"), T("PCBT")], ["X"])).toEqual(["PCBC", "PCBT"]);
    expect(pushCompanies([], ["X"])).toEqual(["X"]);
  });
});

describe("sorting what moves", () => {
  const items = [
    { id: "addr", label: "Addresses", shared: true, used: true },
    { id: "mop", label: "Methods of payment", shared: false, used: true },
    { id: "old", label: "Old thing", shared: false, used: false },
    { id: "pp", label: "Posting profiles", shared: false, used: true },
  ];
  it("leaves shared things in place, copies the used ones as they are, and gives a reason for the rest", () => {
    const rows = sortItems(items, { pp: "change" });
    expect(rows.map((r) => [r.id, r.move, !!r.skip])).toEqual([["addr", "shared", false], ["mop", "as_is", false], ["old", "as_is", true], ["pp", "change", false]]);
    expect(rows[0].why).toMatch(/once for every company/);
    expect(rows[2].why).toMatch(/Not used/);
  });
  it("a shared item cannot be skipped away, and a person may skip any other", () => {
    const rows = sortItems(items, { addr: "skip", mop: "skip" });
    expect(rows[0].move).toBe("shared");
    expect(rows[1]).toMatchObject({ skip: true, why: "Not copied, you chose this" });
  });
});

describe("changes per company", () => {
  it("the second company starts as the first, and its own change for a field is kept", () => {
    const out = startAs({ PCBC: [{ item: "pp", field: "Account", to: "1100" }, { item: "mop", field: "Name", to: "Cash C" }], PCBT: [{ item: "mop", field: "Name", to: "Cash T" }] }, "PCBC", ["PCBT"]);
    expect(out.PCBT).toEqual([{ item: "mop", field: "Name", to: "Cash T" }, { item: "pp", field: "Account", to: "1100" }]);
    expect(out.PCBC).toHaveLength(2);
  });
});

describe("the warning before a shared item is changed", () => {
  it("only for a shared item, and it names the companies", () => {
    expect(sharedWarning("Addresses", false, ["A"])).toBeNull();
    expect(sharedWarning("Addresses", true, ["A"])).toBe("Addresses is shared. A change here changes it for every company.");
    expect(sharedWarning("Addresses", true, ["A", "B"])).toContain("including A, B");
  });
});

describe("hasCompanyOf", () => {
  const model = [{ name: "ProjectId", label: "Project id", type: "String", required: true, key: true }];
  it("follows the metadata: a list with dataAreaId is per company, even though the stored fields drop it", () => {
    expect(hasCompanyOf({ model, extra: { shared: false } })).toBe(true);
    expect(scopeOf({}, model, hasCompanyOf({ model, extra: { shared: false } }))).toBe("co");
  });
  it("a list D365 shares stays shared", () => {
    expect(hasCompanyOf({ model, extra: { shared: true } })).toBe(false);
  });
  it("not known is not shared", () => {
    expect(hasCompanyOf({ model, extra: {} })).toBeNull();
    expect(scopeOf({}, model, hasCompanyOf({ model, extra: {} }))).toBe("co");
  });
});
