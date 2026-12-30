import { describe, expect, it } from "vitest";
import { accountMapOf, translateAccounts } from "./accountMap";

const map = accountMapOf([
  { OldAccount: "50901002; 50901004", Group: "", NewAccount: "62010001" },
  { OldAccount: "10101004", Group: "", NewAccount: "12010005" },
  { OldAccount: "10101004", Group: "09-CRAN", NewAccount: "12010007" },
  { OldAccount: "10101099", Group: "", NewAccount: "" },
]);
const spec = { fields: ["Main", "Offset"], group: "Group" };

describe("the account map", () => {
  it("reads several old accounts on one line, and a group's own line before the line for every group", () => {
    expect(map.lookup("50901004", "")).toEqual({ to: "62010001" });
    expect(map.lookup("50901002", "09-CRAN")).toEqual({ to: "62010001" });
    expect(map.lookup("10101004", "09-cran")).toEqual({ to: "12010007" });
    expect(map.lookup("10101004", "04-MACH")).toEqual({ to: "12010005" });
    expect(map.lookup("10101099", "")).toBeNull();
  });

  it("keeps the dimensions of a display value, leaves a value a person set, and names what it cannot translate", () => {
    const rows = [{ Group: "09-CRAN", Main: "10101004-001", Offset: "50901004" }, { Group: "", Main: "77777777", Offset: "10101004" }];
    const out = translateAccounts(rows, spec, map, (r, field) => r.Main === "77777777" && field === "Main");
    expect(out.rows).toEqual([{ Group: "09-CRAN", Main: "12010007-001", Offset: "62010001" }, { Group: "", Main: "77777777", Offset: "12010005" }]);
    expect(out.misses).toEqual([]);
    expect(translateAccounts([{ Group: "09-CRAN", Main: "50601004" }], spec, map, () => false).misses).toEqual([{ row: 0, field: "Main", value: "50601004", group: "09-CRAN" }]);
  });
});
