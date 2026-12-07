import { describe, expect, it } from "vitest";
import { readDxf } from "./dxf";
import { readDxfSheet } from "./dxfSheet";
import { buildProposal, type SourceRef } from "./proposal";
import { PCBS_CAD_MAPPING } from "@/extensions/pcbs/cadMapping";
import { dxfOf, productDxf, rebarDxf, specification } from "./testing/dxfSheetFixture";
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

  it("ignores text inside block definitions", () => {
    const withBlock = sheetOf(dxfOf({
      layouts: [{ name: "ZT-A3", paper: [297, 420] }], texts: { "ZT-A3": specification() },
      blocks: [{ name: "BS_TEST_SHAPES", texts: ["WEIGHT", "99.00", "AREA", "CONCRETE VOLUME", "7.00 m3", "REQUIRED QTY. :- 77"] }],
    }));
    const s = withBlock.pages[0].spec;
    expect([s.volume_m3?.value, s.required_qty?.value, s.weight_t?.value]).toEqual([2, 3, 5]);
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
