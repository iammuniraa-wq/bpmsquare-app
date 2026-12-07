import { describe, expect, it } from "vitest";
import { aciToHex, layerColor, readableOn, rgbIntToHex } from "./aci";

describe("AutoCAD colour index", () => {
  it("maps the nine standard colours and the greys", () => {
    expect([1, 2, 3, 4, 5, 6, 8, 9].map(aciToHex)).toEqual(["#ff0000", "#ffff00", "#00ff00", "#00ffff", "#0000ff", "#ff00ff", "#808080", "#c0c0c0"]);
    expect(aciToHex(250)).toBe("#333333");
    expect(aciToHex(255)).toBe("#ffffff");
  });

  it("7 is white or black whichever shows, 0 and 256 are by block and by layer: no colour of their own", () => {
    for (const n of [7, 0, 256, -1, 300, 1.5]) expect(aciToHex(n)).toBeNull();
    expect(aciToHex(null)).toBeNull();
    expect(aciToHex(undefined)).toBeNull();
  });

  it("computes the 10 to 249 range from hue, saturation and value like AutoCAD's table", () => {
    expect(aciToHex(10)).toBe("#ff0000");
    expect(aciToHex(11)).toBe("#ff7f7f");
    expect(aciToHex(12)).toBe("#cc0000");
    expect(aciToHex(30)).toBe("#ff7f00");
    expect(aciToHex(40)).toBe("#ffbf00");
    expect(aciToHex(16)).toBe("#7f0000");
    expect(aciToHex(19)).toBe("#4c2626");
    expect(aciToHex(50)).toBe("#ffff00");
    expect(aciToHex(130)).toBe("#00ffff");
    for (let n = 10; n <= 249; n++) expect(aciToHex(n)).toMatch(/^#[0-9a-f]{6}$/);
    expect(new Set(Array.from({ length: 240 }, (_, i) => aciToHex(i + 10))).size).toBeGreaterThan(200);
  });

  it("a true colour wins over the index", () => {
    expect(rgbIntToHex(0x2040ff)).toBe("#2040ff");
    expect(rgbIntToHex(-1)).toBeNull();
    expect(rgbIntToHex(0x1000000)).toBeNull();
    expect(layerColor({ aci: 1, rgb: "#2040ff" })).toBe("#2040ff");
    expect(layerColor({ aci: 1, rgb: null })).toBe("#ff0000");
    expect(layerColor({ aci: 7, rgb: null })).toBeNull();
  });
});

describe("a colour that can be read on the page", () => {
  const lum = (hex: string) => { const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  it("lightens a dark colour on a dark page and darkens a light colour on a light page", () => {
    for (const c of ["#000000", "#0000ff", "#333333", "#400000"]) expect(lum(readableOn(c, true)!)).toBeGreaterThan(0.18);
    for (const c of ["#ffffff", "#ffff00", "#00ffff", "#c0c0c0"]) expect(lum(readableOn(c, false)!)).toBeLessThan(0.6);
  });
  it("leaves a readable colour alone and refuses a value that is not a colour", () => {
    expect(readableOn("#ff0000", false)).toBe("#ff0000");
    expect(readableOn("#ff0000", true)).toBe("#ff0000");
    expect(readableOn("red", false)).toBeNull();
    expect(readableOn(null, true)).toBeNull();
  });
});
