import { describe, expect, it } from "vitest";
import { readDxf } from "./dxf";
import { readDxfSheet } from "./dxfSheet";
import { buildProposal, type SourceRef } from "./proposal";
import { PCBS_CAD_MAPPING } from "@/extensions/pcbs/cadMapping";
import { dxfOf, productDxf, rebarDxf, specification, type SheetText } from "./testing/dxfSheetFixture";
import type { SheetRead } from "./sheetTypes";

// The DXF sheet reader on made-up (ZTEST) DXF files written by testing/dxfSheetFixture.ts: the file is read by the real DXF reader, its rows go
// through readDxfSheet, and the resulting SheetRead is what the PDF reader would give for the same drawing.

const sheetOf = (text: string): SheetRead => {
  const out = readDxf(text);
  if (!out.ok) throw new Error(out.message);
  return readDxfSheet({ items: out.items, truncated: out.coverage.truncated });
};
const val = <T,>(c: { value: T } | undefined): T | undefined => c?.value;
const ref = (no: string, rev: string): SourceRef => ({ drawing_id: `d-${no}`, drawing_no: no, revision_id: `r-${no}`, rev_label: rev });

describe("a product sheet", () => {
  const read = sheetOf(productDxf());
  const page = read.pages.find((p) => p.title.dwg_no)!;

  it("reads the specification table by pairing each label with the value beside it", () => {
    const s = page.spec;
    expect(val(s.required_qty)).toBe(3);
    expect(val(s.area_m2)).toBe(10.5);
    expect(val(s.weight_t)).toBe(5);
    expect(val(s.volume_m3)).toBe(2);
    expect(val(s.insulation_m2)).toBe(9);
    expect(val(s.colour1)).toBe("GRAY");
    expect(val(s.colour1_volume_m3)).toBe(2);
    expect(s.colour2).toBeUndefined();
    expect(val(s.cement)).toBe("O.P.C");
    expect(val(s.fc_mpa)).toBe(35);
    expect(val(s.fci_mpa)).toBe(20);
    expect(val(s.cover_mm)).toBe(25);
    expect(val(s.rebar_spec)).toBe("ASTM A 615 GRADE 60");
    expect(val(s.mesh_spec)).toBe("ASTM A 1064 or BS4483");
  });

  it("says which sheet and where each value was read", () => {
    expect(page.spec.volume_m3!.evidence).toMatchObject({ sheet: "Sheet ZT-A3", origin: "text", quote: expect.stringContaining("CONCRETE VOLUME 2.00") });
    expect(page.spec.volume_m3!.evidence.region).toHaveLength(4);
    expect(read.file).toBe("dxf");
  });

  it("pairs each catalogue line with its quantity and unit, which sit lower than its description", () => {
    expect(page.catalogue.map((c) => [c.no, c.text, c.qty, c.unit])).toEqual([
      ["1", "LIFTING STRANDS 2Ø12.5mm", 4, "pcs"],
      ["3", "TIES PDM 150, (10*3130, 2*2730)", 15, "pcs"], // its unit was typed twice on the sheet
      ["4", "INSULATION", 9, "m2"],
    ]);
    expect(page.notes).toEqual(["The material catalogue skips item 2: it may be an accessory that is not in the text of the sheet"]);
  });

  it("reads the title block from the values under their labels, and the revisions", () => {
    expect(Object.fromEntries(Object.entries(page.title).map(([k, v]) => [k, v!.value]))).toEqual({
      dwg_no: "ZT-IPL-7001", job_no: "09-2099", rev: "C", client: "ZTEST CLIENT CO", project: "DEVELOPMENT OF DESIGN AND BUILD OF ZTEST PROJECT SITE 9", drawing_title: "FABRICATION DRAWING FOR ZT-IPL-7001",
    });
    expect(page.revisions.map((r) => [r.rev, r.date, r.description, r.by])).toEqual([["B", "02 FEB 2099", "AS CLOUDED", "ZT"], ["A", "01 JAN 2099", "ISSUED FOR PRODUCTION", "ZT"]]);
  });

  it("finds nothing missing", () => { expect(read.misses).toEqual([]); });

  it("ignores text inside block definitions that are not placed on the sheet", () => {
    const withBlock = sheetOf(dxfOf({
      layouts: [{ name: "ZT-A3", paper: [297, 420] }], texts: { "ZT-A3": specification() },
      blocks: [{ name: "BS_TEST_SHAPES", texts: ["WEIGHT", "99.00", "AREA", "CONCRETE VOLUME", "7.00 m3", "REQUIRED QTY. :- 77"] }],
    }));
    const s = withBlock.pages[0].spec;
    expect([s.volume_m3?.value, s.required_qty?.value, s.weight_t?.value]).toEqual([2, 3, 5]);
  });
});

// A title block drawn as a block (ZTEST, made up): its labels live in the block definition, the values are typed on the sheet beside them.
describe("a title block that is a block", () => {
  const L = (x: number, y: number, s: string, h = 1.5): SheetText => ({ at: [x, y], s, h });
  const labels: SheetText[] = [
    L(348, 290.6, "REQUIRED QTY.  :-", 2.8), L(357.7, 288.3, "SPECIFICATION :-", 2),
    L(347.1, 282.6, "NET AREA ="), L(365.7, 282.7, "m²"), L(347.1, 278.5, "CONCRE. VOL. ="), L(366, 278.5, "m³"), L(370.9, 278.4, "WEIGHT   ="), L(389.1, 278.5, "Ton."),
    L(370.5, 274.3, "COLOUR:-"), L(393.6, 274.3, "VOLUME ="), L(409.3, 274.3, "m³"), L(370.5, 270.1, "COLOUR:-"), L(393.6, 270.2, "VOLUME ="), L(409.3, 270.2, "m³"),
    L(347.4, 266, "CEMENT TYPE :-"), L(363.2, 266, "O.P.C"), L(347.4, 261.8, "CONCRETE STRENGTH:    fc  ="), L(373.6, 261.8, "35"), L(376.9, 261.8, "MPa @ 28 days"),
    L(359.3, 238.7, "CAST IN MATERIAL :-", 2), L(350.2, 234.4, "ITEM", 1.8), L(376.8, 234.4, "DESCRIPTION", 1.8), L(401.5, 234.4, "QTY.", 1.8), L(408.7, 234.4, "UNIT", 1.8),
    L(370.2, 190.8, "LEGENDS, FINISHES & ABBREVIATIONS :-", 2), L(378.7, 7.7, "DWG. NO."), L(408.5, 7.7, "REV."),
  ];
  // On the sheet the block is placed at x = 500, so every value sits 500 to the right of its label's position in the definition.
  const values: SheetText[] = [
    L(897.6, 290.6, "1", 2.8), L(861.4, 282.6, "8.02"), L(861.4, 278.5, "2.09"), L(883, 278.5, "5.23"), L(881.1, 274.3, "WHITE"), L(881.1, 270.2, "GREY"), L(903.8, 270.2, "2.09"),
    L(850.1, 230.1, "1", 1.25), L(855.8, 229.2, "ZT ANCHOR 5T"), L(900.6, 228.6, "4"), L(906.8, 228.5, "PCS."),
    L(850.3, 225.7, "2", 1.25), L(855.8, 225.1, "ZT DOWEL BAR"), L(900.6, 224.5, "2"), L(906.8, 224.4, "PCS."),
    L(893.9, 6.6, "ZT-IPN-9001", 2.5), L(908, 3.1, "A", 2),
  ];
  const sheet = (o: { blocks: NonNullable<Parameters<typeof dxfOf>[0]["blocks"]>; inserts: NonNullable<Parameters<typeof dxfOf>[0]["inserts"]> }) =>
    sheetOf(dxfOf({ layouts: [{ name: "ZT-A3", paper: [297, 420] }], texts: { "ZT-A3": values }, ...o }));
  const expectRead = (read: SheetRead) => {
    const page = read.pages.find((p) => Object.keys(p.spec).length > 0)!;
    expect(Object.fromEntries(Object.entries(page.spec).map(([k, v]) => [k, v!.value]))).toEqual({
      required_qty: 1, area_m2: 8.02, volume_m3: 2.09, weight_t: 5.23, colour1: "WHITE", colour2: "GREY", colour2_volume_m3: 2.09, cement: "O.P.C", fc_mpa: 35,
    });
    expect(page.catalogue.map((c) => [c.no, c.text, c.qty, c.unit])).toEqual([["1", "ZT ANCHOR 5T", 4, "pcs"], ["2", "ZT DOWEL BAR", 2, "pcs"]]);
    expect(page.title.dwg_no?.value).toBe("ZT-IPN-9001");
  };

  it("reads the labels of the placed block beside the values on the sheet", () => {
    expectRead(sheet({ blocks: [{ name: "ZT_TITLE", texts: labels }], inserts: [{ layout: "ZT-A3", name: "ZT_TITLE", at: [500, 0] }] }));
  });

  it("follows a block placed inside another block, and a scaled placement", () => {
    expectRead(sheet({ blocks: [{ name: "ZT_TITLE", texts: labels }, { name: "ZT_FRAME", texts: [], inserts: [{ name: "ZT_TITLE", at: [0, 0] }] }], inserts: [{ layout: "ZT-A3", name: "ZT_FRAME", at: [500, 0] }] }));
    const half = labels.map((t) => ({ ...t, at: [t.at[0] / 2, t.at[1] / 2] as [number, number], h: (t.h ?? 1.5) / 2 }));
    expectRead(sheet({ blocks: [{ name: "ZT_TITLE", texts: half }], inserts: [{ layout: "ZT-A3", name: "ZT_TITLE", at: [500, 0], scale: 2 }] }));
  });

  it("does not repeat the text of a symbol placed many times on one sheet", () => {
    // Placed above the real table, the tag's text would be read first if it were repeated on the sheet.
    const placed = (n: number) => sheetOf(dxfOf({
      layouts: [{ name: "ZT-A3", paper: [297, 420] }], texts: { "ZT-A3": specification() },
      blocks: [{ name: "ZT_TAG", texts: [L(0, 0, "REQUIRED QTY. :- 77"), L(0, -3, "WEIGHT 99.00 Ton.")] }],
      inserts: Array.from({ length: n }, (_, i) => ({ layout: "ZT-A3", name: "ZT_TAG", at: [900 + i * 5, 300] as [number, number] })),
    })).pages[0].spec;
    expect([placed(3).required_qty?.value, placed(3).weight_t?.value]).toEqual([3, 5]);
    expect(placed(1).required_qty?.value).toBe(77);
  });
});

describe("a rebar sheet", () => {
  const out = readDxf(rebarDxf());
  if (!out.ok) throw new Error(out.message);
  const read = readDxfSheet({ items: out.items });
  const rebar = read.pages.find((p) => p.rebar)!.rebar!;

  it("reads the table without doubling its text, and works out what the table does not store", () => {
    expect(rebar.rows.map((r) => [r.mark, r.dia_mm, r.qty, r.length_mm, r.unit_wt_kg, r.weight_kg])).toEqual([
      ["1", 12, 2, 4510, 4.004, 8.01],
      ["2", 12, 4, 8335, 7.4, 29.6],
      ["2a", 10, 2, 8335, 5.139, 10.28],
      ["3", 16, 4, 3860, 6.092, 24.37],
      ["4", 6, 56, 775, 0.172, 9.63],
    ]);
    expect(rebar.rows[0].shape).toEqual([300, 3260, 300, 650]);
    expect(rebar.rows[0].evidence).toMatchObject({ sheet: "Model space", quote: "Mark 1: Ø12 x 2 (300+3260+300+650 = 4510 mm), 8.01 kg" });
    expect(rebar.total).toBeNull();
  });

  it("does not ask for a rebar total the file never stores", () => { expect(read.misses.some((m) => /total/i.test(m))).toBe(false); });

  it("reads the mesh notes from model space, one per size", () => {
    const mesh = read.pages.flatMap((p) => p.mesh);
    expect([...new Set(mesh.map((m) => m.text))]).toEqual(["10@200 A393 WWM", "6@200 A252 WWM"]);
    expect(mesh[0].evidence.sheet).toBe("Model space");
  });

  it("keeps the standard bar-shape blocks' text out of the reading, but in Everything read", () => {
    expect(out.items.filter((i) => i.group === "text" && i.source.block === "BS_TEST_SHAPES")).toHaveLength(3);
    expect(read.pages.every((p) => !p.rebar || p.rebar.rows.every((r) => r.dia_mm > 0))).toBe(true);
  });
});

describe("the proposal from DXF sheets", () => {
  const main = sheetOf(productDxf());
  const reb = sheetOf(rebarDxf());
  const p = buildProposal({ cfg: PCBS_CAD_MAPPING, base: "ZT-IPL-7001", typeCode: "IPL", main: { ref: ref("ZT-IPL-7001", "C"), read: main }, sheets: [], rebar: { ref: ref("ZT-IPL-7001R", "B"), read: reb } })!;

  it("has concrete, rebar per diameter, mesh needing a quantity and the accessories", () => {
    expect(p.files).toEqual({ main: "dxf", rebar: "dxf" });
    expect(p.lines.filter((l) => l.kind === "concrete").map((l) => [l.qty, l.unit])).toEqual([[2, "m3"]]);
    expect(p.lines.filter((l) => l.kind === "rebar").map((l) => [l.label, l.qty])).toEqual([["Rebar Ø6 mm", 9.63], ["Rebar Ø10 mm", 10.28], ["Rebar Ø12 mm", 37.61], ["Rebar Ø16 mm", 24.37]]);
    expect(p.lines.filter((l) => l.kind === "mesh").map((l) => [l.label, l.qty, l.status])).toEqual([["Mesh Ø10@200 A393", null, "qty_needed"], ["Mesh Ø6@200 A252", null, "qty_needed"]]);
    expect(p.lines.filter((l) => l.kind === "accessory")).toHaveLength(3);
    expect(p.spec.required_qty?.value).toBe(3);
  });

  it("checks the weight against the volume", () => {
    expect(p.checks.find((c) => c.id === "weight")).toMatchObject({ status: "pass" });
    expect(p.checks.find((c) => c.id === "rebar_drawing")).toMatchObject({ status: "pass" });
  });
});

describe("limits", () => {
  it("says when text beyond the row limit was not read", () => {
    const out = readDxf(productDxf());
    if (!out.ok) throw new Error();
    expect(readDxfSheet({ items: out.items, truncated: { text: 12 } }).misses).toContain("12 texts of the file were beyond the row limit and were not read");
  });

  it("an empty drawing has nothing to propose from", () => {
    const read = sheetOf(dxfOf({ texts: { Model: [{ at: [0, 0], s: "hello" }] } }));
    expect(read.misses).toContain("No specification table and no bending schedule was found in the text of this sheet");
  });
});

describe("block definitions that hold a lot of text", () => {
  it("lists the first few thousand and counts the rest, so the text of the sheet keeps its place in the list", () => {
    const many = Array.from({ length: 3100 }, (_, i) => `t${i}`);
    const out = readDxf(dxfOf({ layouts: [{ name: "ZT-A3", paper: [297, 420] }], texts: { "ZT-A3": specification() }, blocks: [{ name: "BIG", texts: many }] }));
    if (!out.ok) throw new Error();
    expect(out.coverage.truncated.block_text).toBe(100);
    expect(out.items.filter((i) => i.group === "text" && i.source.block === "BIG")).toHaveLength(3000);
    expect(out.warnings.some((w) => /100 texts inside block definitions are not listed/.test(w))).toBe(true);
    expect(readDxfSheet({ items: out.items, truncated: out.coverage.truncated }).pages[0].spec.volume_m3?.value).toBe(2);
  });
});
