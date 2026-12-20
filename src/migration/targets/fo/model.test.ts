import { describe, expect, it } from "vitest";
import { modelFields, words } from "./model";

describe("F&O entity fields", () => {
  it("names fields in words", () => {
    expect(words("CustomerAccount")).toBe("Customer account");
    expect(words("DefaultDimensionDisplayValue")).toBe("Default dimension display value");
    expect(words("VATNum")).toBe("VAT num");
  });
  it("keeps writable, switched-on fields once, without the company", () => {
    const f = modelFields([
      { Name: "dataAreaId", DataType: "String", IsKey: true, IsMandatory: true },
      { Name: "CustomerAccount", DataType: "String", IsKey: true, IsMandatory: true },
      { Name: "CustomerGroupId", DataType: "String", IsMandatory: true },
      { Name: "CustomerGroupId", DataType: "String" },
      { Name: "OffConfig", ConfigurationEnabled: false },
      { Name: "Computed", AllowEdit: false, AllowEditOnCreate: false },
      { Name: "bad name" },
    ]);
    expect(f.map((x) => x.name)).toEqual(["CustomerAccount", "CustomerGroupId"]);
    expect(f[0]).toEqual({ name: "CustomerAccount", label: "Customer account", type: "String", required: true, key: true });
  });
});
