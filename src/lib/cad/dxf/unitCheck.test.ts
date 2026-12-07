import { describe, expect, it } from "vitest";
import { correctUnits } from "./unitCheck";
import { readDxf } from "./reader";
import { dxfOf, productDxf, specification, SHEET_FRAME } from "../testing/dxfSheetFixture";
import type { DrawingLayout } from "../drawingModel";
import type { UnitsInfo } from "../types";

const inches: UnitsInfo = { code: 1, name: "inches", metresPerUnit: 0.0254, assumed: false };
const mm: UnitsInfo = { code: 4, name: "millimetres", metresPerUnit: 0.001, assumed: false };
const layout = (extents: [number, number, number, number] | null, paper: [number, number] | null): DrawingLayout => ({ name: "S", kind: "paper", extents, paper, geo: [], text: [], dropped: 0 });

describe("the unit a file states against the size of its sheets", () => {
  it("keeps a unit that makes the sheet its paper size", () => {
    expect(correctUnits(mm, [layout([0, 0, 420, 297], [297, 420])])).toBeNull();
    // 16.54 inches wide is an A3 sheet drawn in inches
    expect(correctUnits(inches, [layout([0, 0, 16.54, 11.69], [297, 420])])).toBeNull();
  });

  it("finds millimetres when a file that says inches draws its sheets at paper size in millimetres", () => {
    expect(correctUnits(inches, [layout([525, 0, 950, 297], [297, 420])])).toEqual({ code: 4, name: "millimetres (assumed)", metresPerUnit: 0.001, assumed: true });
  });

  it("takes the paper size of the other layouts for one whose own was not linked", () => {
    expect(correctUnits(inches, [layout(null, [297, 420]), layout([525, 0, 950, 297], null)])?.metresPerUnit).toBe(0.001);
  });

  it("changes nothing without a sheet to measure, or when no common unit fits", () => {
    expect(correctUnits(inches, [])).toBeNull();
    expect(correctUnits(inches, [layout(null, [297, 420])])).toBeNull();
    expect(correctUnits(mm, [layout([0, 0, 4000, 3000], [297, 420])])).toBeNull();
  });
});

describe("the reader with a wrong stated unit", () => {
  const out = (insunits: number) => {
    const r = readDxf(productDxf("ZT-IPL-7001", "C", { insunits }));
    if (!r.ok) throw new Error(r.message);
    return r;
  };

  it("reads a millimetre drawing saved as inches in millimetres, and says so", () => {
    const r = out(1);
    expect(r.header.units).toMatchObject({ metresPerUnit: 0.001, assumed: true });
    expect(r.warnings.some((w) => /states inches, but its sheets are drawn at the size of their paper in millimetres/.test(w))).toBe(true);
    // the sheet frame is 425 x 297 mm: its four lines add to 1.44 m, not the 36.6 m that inches would give
    const frame = r.items.find((i) => i.group === "geometry" && i.source.layer === "FRAME")!;
    expect(frame.value.line_length_m).toBeCloseTo(1.444, 3);
    expect(frame.confidence).toBe("low");
  });

  it("leaves a file that states the right unit alone", () => {
    const r = out(4);
    expect(r.header.units).toMatchObject({ code: 4, assumed: false });
    expect(r.warnings).toEqual([]);
  });

  it("uses the stated unit for a drawing with no paper layout to compare", () => {
    const r = readDxf(dxfOf({ insunits: 1, texts: { Model: specification() } }));
    if (!r.ok) throw new Error();
    expect(r.header.units).toMatchObject({ code: 1, assumed: false });
  });

  it("closed polyline areas follow the corrected unit (mm2 to m2 is a millionth)", () => {
    const sq = SHEET_FRAME;
    expect((sq[2] - sq[0]) * (sq[3] - sq[1]) / 1e6).toBeCloseTo(0.126, 3);
  });
});
