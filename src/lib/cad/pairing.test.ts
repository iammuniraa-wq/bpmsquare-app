import { describe, expect, it } from "vitest";
import { pairSheets, titleFor, withRoleOverrides } from "./pairing";
import { PCBS_CAD_MAPPING } from "@/extensions/pcbs/cadMapping";

const numbers = PCBS_CAD_MAPPING.numbers;

describe("pairSheets", () => {
  it("groups a main sheet, its rebar drawing and an extra sheet by number, main first", () => {
    const out = pairSheets(["V2C-IPL-1001R.pdf", "V2C-IPL-1001-C-EXTERNAL WALL.pdf", "V2C-IPL-1001A.dxf", "V2C-IPL-1002-B.pdf"], numbers);
    expect(out.leftOut).toEqual([]);
    expect(out.products.map((p) => p.base)).toEqual(["V2C-IPL-1001", "V2C-IPL-1002"]);
    expect(out.products[0].entries.map((e) => [e.drawing_no, e.role])).toEqual([["V2C-IPL-1001", "main"], ["V2C-IPL-1001R", "rebar"], ["V2C-IPL-1001A", "sheet"]]);
    expect(out.products[0].entries[0].tail).toBe("EXTERNAL WALL");
  });
  it("makes a file with no known number a drawing of its own, and leaves out a second file with the same number", () => {
    const out = pairSheets(["notes.pdf", "V2C-IPL-1001.pdf", "V2C-IPL-1001-D.dxf"], numbers);
    expect(out.leftOut.map((l) => [l.name, l.reason])).toEqual([["V2C-IPL-1001-D.dxf", "Same drawing number as V2C-IPL-1001.pdf"]]);
    expect(out.products.map((p) => p.entries.map((e) => [e.drawing_no, e.role]))).toEqual([[["NOTES", "main"]], [["V2C-IPL-1001", "main"]]]);
  });
  it("is empty for no files", () => expect(pairSheets([], numbers)).toEqual({ products: [], leftOut: [] }));
});

describe("titleFor", () => {
  it("uses the description of the file name, else the number", () => {
    expect(titleFor({ drawing_no: "V2C-IPL-1001", tail: "EXTERNAL_WALL" })).toBe("EXTERNAL WALL");
    expect(titleFor({ drawing_no: "V2C-IPL-1001R", tail: null })).toBe("V2C-IPL-1001R");
  });
});

describe("withRoleOverrides", () => {
  const base = pairSheets(["V2C-IPL-1001-C-WALL.pdf", "V2C-IPL-1001R.dxf"], numbers);
  it("moves a sheet to the other role and renumbers it", () => {
    const out = withRoleOverrides(pairSheets(["V2C-IPL-1002-B.pdf"], numbers), { 0: "rebar" }, numbers);
    expect(out.products[0].entries.map((e) => [e.drawing_no, e.role])).toEqual([["V2C-IPL-1002R", "rebar"]]);
  });
  it("ignores a change that would give two sheets one number", () => {
    const out = withRoleOverrides(base, { 0: "rebar" }, numbers);
    expect(out.products[0].entries.map((e) => [e.drawing_no, e.role])).toEqual([["V2C-IPL-1001", "main"], ["V2C-IPL-1001R", "rebar"]]);
  });
  it("changes nothing without overrides", () => expect(withRoleOverrides(base, {}, numbers)).toEqual(base));
});
