import { describe, expect, it } from "vitest";
import { PATTERNS, code128Svg, code128Values, code128Widths } from "./code128";

describe("Code 128", () => {
  it("has the 107 symbols, each of the right length and all different", () => {
    expect(PATTERNS.length).toBe(107);
    expect(new Set(PATTERNS).size).toBe(107);
    const sum = (p: string) => [...p].reduce((s, d) => s + Number(d), 0);
    for (const p of PATTERNS.slice(0, 106)) expect(sum(p), p).toBe(11);
    expect(sum(PATTERNS[106])).toBe(13);
  });
  it("puts start, checksum and stop around the text", () => {
    // The well known example PJJ123C: checksum 54 with start A, 55 with start B.
    expect(code128Values("PJJ123C")).toEqual([104, 48, 42, 42, 17, 18, 19, 35, 55, 106]);
    expect(code128Values("123456")).toEqual([105, 12, 34, 56, 44, 106]);
    expect(code128Values("DN-0001")).toEqual([104, 36, 46, 13, 16, 16, 16, 17, 12, 106]);
  });
  it("draws bars for the widths", () => {
    expect(code128Widths("A").slice(0, 6)).toEqual([2, 1, 1, 2, 1, 4]);
    expect(code128Svg("A")).toContain('viewBox="0 0 66 10"');
  });
  it("refuses text it cannot hold", () => {
    expect(() => code128Values("")).toThrow();
    expect(() => code128Values("مرحبا")).toThrow();
  });
});
