import { describe, expect, it } from "vitest";
import { OBJECT_BY_ID } from "../model/objects";
import { keepFrom, rulesFrom, toProposal } from "./proposal";

const def = OBJECT_BY_ID.customers;
const NAMES: Record<string, string> = { number: "CustomerAccount", name: "OrganizationName", tax_number: "SalesTaxGroup_no", phone: "PrimaryContactPhone" };
const input = {
  def, targetName: (f: string) => NAMES[f] ?? null,
  model: [{ name: "CustomerAccount", label: "Customer account", type: "String", required: true, key: true }, { name: "CreditRating", label: "Credit rating", type: "String", required: false, key: false }],
  columns: ["Customer account", "Name", "VAT number", "ID number", "Telephone", "Credit rating", "Record-ID", "Status", "Notes", "Fax"],
  empty: ["Fax"],
};

describe("AI proposal", () => {
  const answer = {
    assignments: [
      { target: "our:number", source: "customer account", transform: "none", param: "", also: [], confidence: "sure", why: "Account numbers." },
      { target: "d365:OrganizationName", source: "Name", transform: "none", param: "", also: [], confidence: "sure", why: "Names." },
      { target: "our:tax_number", source: "VAT number", transform: "tax_id_15", param: "", also: [{ source: "ID number", transform: "tax_id_15", param: "" }, { source: "Ghost", transform: "none", param: "" }], confidence: "sure", why: "VAT, some in ID." },
      { target: "our:phone", source: "Telephone", transform: "phone", param: "966", also: [], confidence: "check", why: "Six formats." },
      { target: "d365:CreditRating", source: "Credit rating", transform: "none", param: "", also: [], confidence: "sure", why: "Ratings." },
      { target: "d365:InventedField", source: "Notes", transform: "none", param: "", also: [], confidence: "sure", why: "x" },
      { target: "our:name", source: "Notes", transform: "none", param: "", also: [], confidence: "sure", why: "a second name" },
      { target: "our:city", source: "Nowhere", transform: "none", param: "", also: [], confidence: "sure", why: "x" },
    ],
    skipped: [{ source: "Record-ID", reason: "system", why: "Ids." }],
    keep: [{ column: "status", match: "equals", values: ["Active"], why: "Inactive to be deleted." }],
    note: "One duplicate.",
  };
  const p = toProposal(answer, input, "2026-12-20T10:00:00Z");

  it("keeps only names found in the file, our fields and the entity", () => {
    const assigns = p.items.filter((i) => i.kind === "assign");
    expect(assigns.map((i) => i.kind === "assign" && i.field)).toEqual(["number", "name", "tax_number", "phone", "x:CreditRating"]);
    const tax = assigns[2];
    expect(tax.kind === "assign" && tax.also).toEqual([{ source: "ID number", transform: "tax_id_15", param: null }]);
    expect(tax.confidence).toBe("check");
    expect(assigns[0]).toMatchObject({ source: "Customer account", confidence: "sure" });
    const phone = assigns[3];
    expect(phone.kind === "assign" && phone.param).toBe("966");
  });

  it("lists every non-empty column without a proposal, and takes the load rule", () => {
    const skips = p.items.filter((i) => i.kind === "skip").map((i) => i.kind === "skip" && [i.source, i.reason, i.confidence]);
    expect(skips).toEqual([["Record-ID", "system", "sure"], ["Status", "no_match", "check"], ["Notes", "no_match", "check"]]);
    expect(p.items.find((i) => i.kind === "keep")).toMatchObject({ rule: { column: "Status", match: "equals", values: ["Active"] } });
    expect(p.note).toBe("One duplicate.");
    expect(p.columns).toBe(10);
  });

  it("turns approved items into field rules and the load rule", () => {
    const rules = rulesFrom(def, p.items);
    expect(rules.find((r) => r.field === "tax_number")).toEqual({ field: "tax_number", source: "VAT number", rule: "as_is", transform: "tax_id_15", also: [{ source: "ID number", transform: "tax_id_15", param: null }] });
    expect(rules.find((r) => r.field === "x:CreditRating")).toEqual({ field: "x:CreditRating", source: "Credit rating", rule: "as_is", target: "CreditRating", label: "Credit rating" });
    expect(keepFrom(p.items)).toEqual({ column: "Status", match: "equals", values: ["Active"] });
  });

  it("survives an empty or broken answer", () => {
    const e = toProposal(null, input, "t");
    expect(e.items.every((i) => i.kind === "skip" && i.reason === "no_match")).toBe(true);
    expect(e.items).toHaveLength(9);
  });
});
