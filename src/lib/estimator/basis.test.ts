import { describe, expect, it } from "vitest";
import { BASIS_GROUP_KEY, basisQty, isBasisLine, isCheckLine, isNonCostLine, measuresOf } from "./basis";

const L = (group_key: string, uom: string, qty: number, code = "x") => ({ group_key, uom, qty, code });

describe("basis lines", () => {
  it("recognises the basis and checks groups by key", () => {
    expect(BASIS_GROUP_KEY).toBe("basis");
    expect(isBasisLine({ group_key: "basis" })).toBe(true);
    expect(isCheckLine({ group_key: "checks" })).toBe(true);
    expect(isNonCostLine({ group_key: "materials" })).toBe(false);
    expect(isNonCostLine({ group_key: null })).toBe(false);
  });
  it("reads the area, volume, weight and count from the first basis line of each unit", () => {
    const lines = [L("materials", "m3", 99), L("basis", "nr", 12), L("basis", "m²", 100), L("basis", "m3", 30), L("basis", "m3", 7), L("basis", "t", 75)];
    expect(measuresOf(lines)).toEqual({ area_m2: 100, volume_m3: 30, weight_t: 75, count: 12 });
  });
  it("says null for a template with no basis", () => {
    expect(measuresOf([L("materials", "m3", 5)])).toEqual({ area_m2: null, volume_m3: null, weight_t: null, count: null });
  });
  it("finds a basis quantity by code", () => {
    expect(basisQty([L("basis", "nr", 4, "n")], "n")).toBe(4);
    expect(basisQty([L("materials", "nr", 4, "n")], "n")).toBe(0);
  });
});
