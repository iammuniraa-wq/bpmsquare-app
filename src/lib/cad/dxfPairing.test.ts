import { describe, expect, it } from "vitest";
import { below, evidenceOf, labelOf, linesAfter, positionedTexts, rightOf, type Tx } from "./dxfPairing";
import type { ExtractItem } from "./types";

const tx = (text: string, x: number, y: number, h = 1.5, layout = "S"): Tx => ({ text, x, y, h, layout, layer: "T" });
const row = (text: string, x: number, y: number, extra: Partial<ExtractItem["source"]> = {}, value: Record<string, unknown> = {}): ExtractItem => ({
  group: "text", key: "TEXT", text, value: { plain: text, height: 1.5, rotation_deg: null, ...value }, source: { layout: "S", layer: "T", bbox: [x, y, x, y], ...extra }, confidence: "high", reason: "",
});

describe("positioned texts", () => {
  it("keeps sheet and model texts with their position and height, whitespace collapsed", () => {
    const out = positionedTexts([row("  CONCRETE   VOLUME ", 10, 20), row("x", 1, 2, { layout: "Model" }, { height: null })]);
    expect(out).toEqual([
      { text: "CONCRETE VOLUME", x: 10, y: 20, h: 1.5, layout: "S", layer: "T" },
      { text: "x", x: 1, y: 2, h: 2.5, layout: "Model", layer: "T" },
    ]);
  });

  it("leaves out text inside a block definition, text without a position, empty text and rotated text", () => {
    const out = positionedTexts([
      row("Tot.No", 0, 0, { block: "BS_8666" }), { ...row("a", 0, 0), source: { layout: "S" } }, row("   ", 1, 1), row("vertical", 1, 1, {}, { rotation_deg: 90 }), row("slanted", 1, 1, {}, { rotation_deg: 5 }),
      { ...row("note", 1, 1), group: "dimension" },
    ]);
    expect(out.map((t) => t.text)).toEqual(["slanted"]);
  });
});

describe("pairing a label with its value", () => {
  const label = tx("Dwg. No. :-", 100, 8);

  it("reads a label without its colon, dash and full stops", () => {
    expect(labelOf(label)).toBe("DWG NO");
    expect(labelOf(tx("REV.", 0, 0))).toBe("REV");
    expect(labelOf(tx("CONCRETE  VOLUME", 0, 0))).toBe("CONCRETE VOLUME");
  });

  it("finds the texts on the label's row to its right, left to right, within a row's height of its own text size", () => {
    const texts = [label, tx("22.66", 130, 8.9), tx("m2", 140, 8), tx("OTHER ROW", 120, 12), tx("LEFT", 90, 8), tx("far", 120, 8 + 2.1)];
    expect(rightOf(label, texts).map((t) => t.text)).toEqual(["22.66", "m2"]);
    expect(rightOf(label, texts, { tol: 4 }).map((t) => t.text)).toEqual(["OTHER ROW", "far", "22.66", "m2"]);
  });

  it("does not pair across sheets", () => {
    expect(rightOf(label, [tx("5", 120, 8, 1.5, "OTHER")])).toEqual([]);
  });

  it("finds the texts under a label, nearest first, within a drop and a side distance", () => {
    const texts = [label, tx("V2C-1", 115, 4), tx("06-2025", 103, 5.5), tx("above", 100, 12), tx("too far", 100, -20), tx("sideways", 190, 5)];
    expect(below(label, texts, { drop: 8, dx: 25 }).map((t) => t.text)).toEqual(["06-2025", "V2C-1"]);
  });

  it("collects the lines that follow a label, top line first", () => {
    const l = tx("PROJECT:", 100, 50);
    const texts = [l, tx("second line", 130, 47), tx("first line", 130, 49), tx("left of it", 105, 49), tx("far below", 130, 30), tx("PRECAST CO.", 130, 52.5)];
    expect(linesAfter(l, texts, { minDx: 10, up: 2, drop: 8 }).map((t) => t.text)).toEqual(["first line", "second line"]);
  });

  it("gives evidence with the sheet and the position, the quote cut to 300 characters", () => {
    const e = evidenceOf(2, "Sheet S", tx("x".repeat(400), 12.4, 56.6));
    expect(e).toMatchObject({ page: 2, sheet: "Sheet S", origin: "text", region: [12, 57, 12, 57] });
    expect(e.quote).toHaveLength(300);
  });
});
