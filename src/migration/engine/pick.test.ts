import { describe, expect, it } from "vitest";
import { keeps, pick } from "./check";

describe("reading a field from a row", () => {
  it("cleans the value and falls back to other columns while it is still empty", () => {
    const rule = { field: "tax_number", source: "VAT", rule: "as_is" as const, transform: "tax_id_15" as const, also: [{ source: "ID number", transform: "tax_id_15" as const }] };
    expect(pick({ VAT: "", "ID number": "310548141400003" }, rule)).toBe("310548141400003");
    expect(pick({ VAT: "300000000000003", "ID number": "310548141400003" }, rule)).toBe("300000000000003");
    expect(pick({ VAT: "12", "ID number": "CR 2050" }, rule)).toBeNull();
    expect(pick({ Street: "P.O Box 7027 Dammam 31462" }, { field: "x:Box", source: "Street", rule: "as_is", transform: "po_box" })).toBe("7027");
    expect(pick({ a: 1 }, undefined)).toBeNull();
  });
  it("moves only rows the load rule keeps", () => {
    expect(keeps({ Status: " active " }, { column: "status", match: "equals", values: ["Active"] })).toBe(true);
    expect(keeps({ Status: "Inactive" }, { column: "Status", match: "equals", values: ["Active"] })).toBe(false);
    expect(keeps({ Status: "Inactive - to be deleted" }, { column: "Status", match: "starts_with", values: ["Active", "Review"] })).toBe(false);
    expect(keeps({ Status: "Review: duplicate" }, { column: "Status", match: "starts_with", values: ["Review"] })).toBe(true);
    expect(keeps({}, null)).toBe(true);
  });
});
