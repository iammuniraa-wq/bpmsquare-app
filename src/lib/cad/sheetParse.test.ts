import { describe, expect, it } from "vitest";
import { readSheet } from "./sheetParse";
import { sheetFixture } from "./testing/sheetFixture";

// The text layers of the two PCBS sample sheets (strings and positions only), read the way the app reads an uploaded PDF.

const main = readSheet(sheetFixture("V2C-IPL-1001-C-EXTERNAL WALL"));
const rebar = readSheet(sheetFixture("V2C-IPL-1001R"));

describe("the main sheet", () => {
  const p1 = main.pages[0];
  it("reads the specification table with the words it came from", () => {
    expect(p1.spec.required_qty?.value).toBe(1);
    expect(p1.spec.area_m2?.value).toBe(22.66);
    expect(p1.spec.volume_m3?.value).toBe(3.92);
    expect(p1.spec.weight_t?.value).toBe(9.8);
    expect(p1.spec.fc_mpa?.value).toBe(40);
    expect(p1.spec.volume_m3?.evidence).toMatchObject({ page: 1, origin: "text" });
    expect(p1.spec.volume_m3?.evidence.quote).toMatch(/3\.92/);
  });
  it("reads the title block and the revision table", () => {
    expect(p1.title.dwg_no?.value).toBe("V2C-IPL-1001");
    expect(p1.title.rev?.value).toBe("C");
    expect(p1.title.client?.value).toMatch(/ROSHN/);
    expect(p1.revisions.length).toBe(3);
  });
  it("reads the catalogue and says an item number is missing instead of hiding it", () => {
    expect(p1.catalogue).toHaveLength(8);
    expect(p1.catalogue.every((c) => c.qty > 0)).toBe(true);
    expect(p1.notes.join(" ")).toMatch(/\b2\b/);
  });
  it("finds no mesh note in the text layer (they are drawn, not typed)", () => {
    expect(main.pages.flatMap((p) => p.mesh)).toHaveLength(0);
  });
  it("the second page is the further sheet 1001A", () => {
    expect(main.pages[1].title.dwg_no?.value).toBe("V2C-IPL-1001A");
    expect(main.pages[1].title.rev?.value).toBe("A");
  });
});

describe("the rebar sheet", () => {
  const r = rebar.pages.find((p) => p.rebar)!.rebar!;
  it("reads every schedule row and the stated total, and they agree", () => {
    expect(r.rows).toHaveLength(15);
    expect(r.total?.value).toBe(137.11);
    expect(Math.round(r.rows.reduce((t, x) => t + x.weight_kg, 0) * 100) / 100).toBe(137.11);
  });
  it("keeps the row's words as evidence", () => {
    expect(r.rows[0].evidence.page).toBeGreaterThan(0);
    expect(r.rows[0].evidence.quote.length).toBeGreaterThan(3);
  });
  it("is the rebar drawing of the product", () => {
    expect(rebar.pages[0].title.dwg_no?.value).toBe("V2C-IPL-1001R");
    expect(rebar.pages[0].title.rev?.value).toBe("B");
  });
});

describe("a sheet without data", () => {
  it("says what was not found and invents nothing", () => {
    const empty = readSheet([{ n: 1, items: [{ page: 1, text: "NOTES", x: 10, y: 10, dx: 30, dy: 0, size: 5 }] }]);
    expect(empty.misses.join(" ")).toMatch(/No specification table/);
    expect(empty.pages[0].spec).toEqual({});
  });
});
