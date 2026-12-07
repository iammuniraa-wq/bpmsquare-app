import { describe, expect, it } from "vitest";
import { readRebarTable } from "./dxfRebar";
import type { Evidence } from "./sheetTypes";

const ev = (quote: string): Evidence => ({ page: 1, sheet: "Model space", quote, origin: "text" });
const head = ["MARK", "DIA.", "QTY", "LENGTH", "UNIT WT", "WEIGHT", "BENDING SHAPE", "A", "B", "C", "D"];
const row = (mark: string, dia: string, qty: string, a = "", b = "", c = "", d = "", stored: [string, string, string] = ["", "", ""]) => [mark, dia, qty, ...stored, "", a, b, c, d];

describe("a rebar schedule from its table cells", () => {
  it("adds the bending shape for the length and works out the weight of one bar and of the row when the table stores none", () => {
    const t = readRebarTable([["REBAR BENDING SCHEDULE", ...Array(10).fill("")], head, row("1", "12", "2", "300", "3260", "300", "650"), row("5", "6", "6", "200", "175", "175", "200")], ev)!;
    expect(t.rows.map((r) => [r.mark, r.length_mm, r.unit_wt_kg, r.weight_kg])).toEqual([["1", 4510, 4.004, 8.01], ["5", 750, 0.166, 1]]);
    expect(t.rejected).toEqual([]);
  });

  it("uses a length, unit weight or weight the table does store", () => {
    const t = readRebarTable([head, row("1", "12", "2", "300", "3260", "300", "650", ["4500", "0.9", "8.1"])], ev)!;
    expect(t.rows[0]).toMatchObject({ length_mm: 4500, unit_wt_kg: 0.9, weight_kg: 8.1 });
  });

  it("reads a stated total, and skips blank rows", () => {
    const t = readRebarTable([head, row("1", "12", "2", "300", "3260", "300", "650"), Array(11).fill(""), ["REBAR TOTAL WEIGHT:", "8.01", ...Array(9).fill("")]], ev)!;
    expect(t.total?.value).toBe(8.01);
    expect(t.rows).toHaveLength(1);
  });

  it("reports a row it cannot read instead of dropping it silently", () => {
    const t = readRebarTable([head, row("9", "12", "2"), row("x", "", "")], ev)!;
    expect(t.rows).toHaveLength(0);
    expect(t.rejected).toEqual(["9 12 2"]);
  });

  it("is not a schedule without MARK, DIA and QTY columns", () => {
    expect(readRebarTable([["Mark", "Pieces", "Weight t"], ["ZT-1", "4", "5.45"]], ev)).toBeNull();
  });

  it("copes with different heading words", () => {
    const t = readRebarTable([["Mark", "Diameter", "Quantity", "A", "B"], ["1", "10", "4", "1000", "500"]], ev)!;
    expect(t.rows[0]).toMatchObject({ dia_mm: 10, qty: 4, length_mm: 1500, weight_kg: 3.7 });
  });
});
