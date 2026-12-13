import { describe, expect, it } from "vitest";
import { PCBS_CAD_MAPPING } from "@/extensions/pcbs/cadMapping";
import { numberPatternProblem } from "./config";
import { ownProduct, parseDrawingNumber, sameProduct, siblingNumbers } from "./drawingNumbers";

const N = PCBS_CAD_MAPPING.numbers;

describe("reading a drawing number", () => {
  it("the shipped pattern is acceptable and keeps its escapes", () => {
    expect(numberPatternProblem(N.pattern)).toBeNull();
    expect(N.pattern).toContain("\\d{2,6}");
    expect(N.typePattern).toContain("\\d+$");
  });
  it("a file name carries the revision and a description after the number", () => {
    const p = parseDrawingNumber("V2C-IPL-1001-C-EXTERNAL WALL.pdf", N)!;
    expect(p).toMatchObject({ base: "V2C-IPL-1001", suffix: null, role: "main", rev: "C", tail: "EXTERNAL WALL", typeCode: "IPL", skip: null });
  });
  it("a plain number is the main drawing of its product", () => {
    expect(parseDrawingNumber("V2C-IPL-1001", N)).toMatchObject({ base: "V2C-IPL-1001", role: "main", typeCode: "IPL" });
  });
  it("a letter after the number is a further sheet, and R is the rebar drawing", () => {
    expect(parseDrawingNumber("V2C-IPL-1001A", N)).toMatchObject({ base: "V2C-IPL-1001", suffix: "A", role: "sheet" });
    expect(parseDrawingNumber("v2c-ipl-1001r", N)).toMatchObject({ base: "V2C-IPL-1001", suffix: "R", role: "rebar" });
    expect(parseDrawingNumber("V2C-IPL-1001R-B", N)).toMatchObject({ role: "rebar", rev: "B" });
  });
  it("a path is reduced to its file name", () => {
    expect(parseDrawingNumber("C:\\drawings\\V2C-SPL-0042A.pdf", N)).toMatchObject({ base: "V2C-SPL-0042", typeCode: "SPL", role: "sheet" });
  });
  it("an MEP drawing is not a product, with the reason", () => {
    const p = parseDrawingNumber("V2C-MEP-0010", N)!;
    expect(p.skip).toMatch(/MEP/);
    expect(parseDrawingNumber("V2C-IPL-1001", N, "MEP coordination")!.skip).toMatch(/MEP/);
    expect(parseDrawingNumber("V2C-IPL-1001", N, "Shop drawing")!.skip).toBeNull();
  });
  it("something that is not a drawing number gives nothing, and a broken pattern is never run", () => {
    expect(parseDrawingNumber("hello world", N)).toBeNull();
    expect(parseDrawingNumber("", N)).toBeNull();
    expect(parseDrawingNumber("V2C-IPL-1001", { ...N, pattern: "(" })).toBeNull();
    expect(numberPatternProblem("(")).not.toBeNull();
    expect(numberPatternProblem("^(.*)$")).toMatch(/base/);
    expect(numberPatternProblem("x".repeat(400))).toMatch(/long/);
  });
  it("pairs a product with its siblings", () => {
    const s = siblingNumbers("V2C-IPL-1001", N);
    expect(s.rebar).toEqual(["V2C-IPL-1001R"]);
    expect(s.sheets).toContain("V2C-IPL-1001A");
    expect(s.sheets).not.toContain("V2C-IPL-1001R");
    expect(sameProduct("V2C-IPL-1001", " v2c-ipl-1001 ")).toBe(true);
    expect(sameProduct("V2C-IPL-1001", "V2C-IPL-1002")).toBe(false);
  });
});

describe("a number the rules do not know (owner 2026-12-13: a file is always read)", () => {
  it("is read as a product of its own, the whole number as its base", () => {
    expect(parseDrawingNumber("ZV-IPL-2026ee", N)).toBeNull();
    const p = ownProduct("ZV-IPL-2026ee", N);
    expect(p).toMatchObject({ base: "ZV-IPL-2026EE", suffix: null, role: "main", skip: null });
    expect(ownProduct("folder/ZV-IPL-2026s.dxf", N).base).toBe("ZV-IPL-2026S");
  });
});
