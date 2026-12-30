// A small DXF writer for the sheet-reader tests, and a made-up precast product sheet (ZTEST, nothing from a client) laid out the way a plotted
// shop drawing is: labels in a column, values beside them (some a row lower or higher, as an MTEXT sits against a TEXT), a catalogue whose
// quantities sit a little below their descriptions, a title block whose values sit under their labels. Test helper only.

export type SheetText = { at: [number, number]; s: string; m?: boolean; h?: number; layer?: string };
export type SheetTable = { layout: string; at: [number, number]; rows: string[][] };
export type SheetDxf = {
  insunits?: number;
  /** Paper layouts: name and paper size in millimetres. */
  layouts?: { name: string; paper: [number, number] }[];
  texts?: Record<string, SheetText[]>;
  /** Frame rectangles per layout, drawn as four lines (gives the layout its extent). */
  frames?: Record<string, [number, number, number, number]>;
  tables?: SheetTable[];
  /** Block definitions: plain strings sit at the block's origin, positioned texts where given; a block may place other blocks. */
  blocks?: { name: string; texts: (string | SheetText)[]; inserts?: { name: string; at: [number, number] }[] }[];
  /** Blocks placed on a layout. */
  inserts?: { layout: string; name: string; at: [number, number]; scale?: number }[];
};

class W {
  out: string[] = [];
  n = 0x200;
  p(code: number, val: string | number): this { this.out.push(String(code), String(val)); return this; }
  h(): string { return (this.n++).toString(16).toUpperCase(); }
}

function head(w: W, type: string, layer: string, layout: string): void {
  w.p(0, type).p(5, w.h());
  if (layout !== "Model") w.p(67, 1).p(410, layout);
  w.p(100, "AcDbEntity").p(8, layer);
}

export function dxfOf(o: SheetDxf): string {
  const w = new W();
  w.p(0, "SECTION").p(2, "HEADER").p(9, "$ACADVER").p(1, "AC1027").p(9, "$INSUNITS").p(70, o.insunits ?? 4).p(0, "ENDSEC");
  if (o.blocks?.length) {
    w.p(0, "SECTION").p(2, "BLOCKS");
    for (const b of o.blocks) {
      w.p(0, "BLOCK").p(5, w.h()).p(100, "AcDbEntity").p(8, "0").p(100, "AcDbBlockBegin").p(2, b.name).p(70, 0).p(10, 0).p(20, 0).p(30, 0).p(3, b.name);
      for (const s of b.texts) {
        const t: SheetText = typeof s === "string" ? { at: [0, 0], s, h: 2 } : s;
        w.p(0, "TEXT").p(5, w.h()).p(100, "AcDbEntity").p(8, "0").p(100, "AcDbText").p(10, t.at[0]).p(20, t.at[1]).p(30, 0).p(40, t.h ?? 1.5).p(1, t.s).p(100, "AcDbText");
      }
      for (const i of b.inserts ?? []) w.p(0, "INSERT").p(5, w.h()).p(100, "AcDbEntity").p(8, "0").p(100, "AcDbBlockReference").p(2, i.name).p(10, i.at[0]).p(20, i.at[1]).p(30, 0);
      w.p(0, "ENDBLK").p(5, w.h()).p(100, "AcDbEntity").p(8, "0").p(100, "AcDbBlockEnd");
    }
    w.p(0, "ENDSEC");
  }
  w.p(0, "SECTION").p(2, "ENTITIES");
  for (const [layout, list] of Object.entries(o.texts ?? {})) {
    for (const t of list) {
      head(w, t.m ? "MTEXT" : "TEXT", t.layer ?? "TITLE TEXT", layout);
      if (t.m) w.p(100, "AcDbMText").p(10, t.at[0]).p(20, t.at[1]).p(30, 0).p(40, t.h ?? 1.5).p(41, 80).p(1, t.s);
      else w.p(100, "AcDbText").p(10, t.at[0]).p(20, t.at[1]).p(30, 0).p(40, t.h ?? 1.5).p(1, t.s).p(100, "AcDbText");
    }
  }
  for (const i of o.inserts ?? []) {
    head(w, "INSERT", "TITLE", i.layout);
    w.p(100, "AcDbBlockReference").p(2, i.name).p(10, i.at[0]).p(20, i.at[1]).p(30, 0);
    if (i.scale !== undefined) w.p(41, i.scale).p(42, i.scale).p(43, i.scale);
  }
  for (const [layout, [x0, y0, x1, y1]] of Object.entries(o.frames ?? {})) {
    for (const [a, b] of [[[x0, y0], [x1, y0]], [[x1, y0], [x1, y1]], [[x1, y1], [x0, y1]], [[x0, y1], [x0, y0]]] as [number, number][][]) {
      head(w, "LINE", "FRAME", layout);
      w.p(100, "AcDbLine").p(10, a[0]).p(20, a[1]).p(30, 0).p(11, b[0]).p(21, b[1]).p(31, 0);
    }
  }
  for (const t of o.tables ?? []) {
    head(w, "ACAD_TABLE", "SCHEDULE", t.layout);
    w.p(100, "AcDbBlockReference").p(2, "*T1").p(10, t.at[0]).p(20, t.at[1]).p(30, 0).p(100, "AcDbTable").p(91, t.rows.length).p(92, t.rows[0]?.length ?? 0);
    // A real cell stores its words twice, in the value record (302) and again in group 1.
    for (const row of t.rows) for (const c of row) { w.p(171, 1).p(173, 0).p(175, 1).p(176, 1).p(91, 1).p(1, c).p(301, "CELL_VALUE").p(302, c).p(300, ""); }
  }
  w.p(0, "ENDSEC");
  if (o.layouts?.length) {
    w.p(0, "SECTION").p(2, "OBJECTS");
    w.p(0, "LAYOUT").p(5, w.h()).p(330, "1A").p(100, "AcDbPlotSettings").p(4, "").p(44, 0).p(45, 0).p(100, "AcDbLayout").p(1, "Model").p(70, 1).p(71, 0).p(330, "1F");
    o.layouts.forEach((l, i) => w.p(0, "LAYOUT").p(5, w.h()).p(330, "1A").p(100, "AcDbPlotSettings").p(4, "A3").p(44, l.paper[0]).p(45, l.paper[1]).p(100, "AcDbLayout").p(1, l.name).p(70, 1).p(71, i + 1).p(330, "1B"));
    w.p(0, "ENDSEC");
  }
  w.p(0, "EOF");
  return w.out.join("\n") + "\n";
}

const T = (x: number, y: number, s: string, m = false, h = 1.5): SheetText => ({ at: [x, y], s, m, h });

/** The title block: labels in a row, values a row under them; client, project, drawing title and a two-line revision table. */
export function titleBlock(dwg: string, rev: string): SheetText[] {
  return [
    T(886, 8, "SCALE"), T(903, 8, "JOB NO."), T(914, 8, "DWG. NO."), T(944, 8, "REV."),
    T(885, 5, "AS SHOWN"), T(893, 5, "A3"), T(903, 5, "09-2099"), T(930, 6, dwg, false, 2), T(944, 3, rev, false, 2),
    T(891, 16, "DRAWING TITLE:"), T(914, 13, `FABRICATION DRAWING FOR  ${dwg}`, false, 2),
    T(883, 136, "CLIENT :", false, 1.5), T(913, 134, "ZTEST CLIENT CO"), T(913, 131, "1 Test Road"),
    T(883, 46, "PROJECT:"), T(917, 44, "DEVELOPMENT OF DESIGN AND BUILD OF"), T(918, 41, "ZTEST PROJECT SITE 9"),
    T(884, 142, "REV."), T(891, 142, "DATE"), T(914, 142, "DESCRIPTION"), T(943, 142, "ISSUED BY"),
    T(884, 144, "A"), T(887, 143, "01 JAN 2099"), T(905, 144, "ISSUED FOR PRODUCTION"), T(942, 144, "ZT"),
    T(884, 147, "B"), T(887, 147, "02 FEB 2099"), T(905, 147, "AS CLOUDED"), T(942, 147, "ZT"),
  ];
}

export type ProductOptions = { qty?: number; volume?: number; weight?: number };

/** The specification table and material catalogue of one made-up product (3 pieces, 2.00 m3, 5.00 t), item 2 of the catalogue missing and a unit typed twice on one row. */
export function specification(o: ProductOptions = {}): SheetText[] {
  const qty = String(o.qty ?? 3).padStart(2, "0");
  const vol = (o.volume ?? 2).toFixed(2), wt = (o.weight ?? 5).toFixed(2);
  return [
    T(893, 288.7, "SPECIFICATION :-", true, 2),
    T(918, 294, `\\pxql;REQUIRED QTY.  :-^I^I${qty}`, true, 2.8),
    T(883, 283, "AREA"), T(906, 283, "10.50"), T(912, 283, "m²"), T(919, 283, "WEIGHT"), T(938, 283, wt), T(943, 283, "Ton."),
    T(883, 278.9, "CONCRETE  VOLUME"), T(906.6, 278.9, vol), T(912, 279, "m³"), T(919, 278.9, "INSULATION"), T(938, 278.9, "9.00"), T(943.6, 279, "m²"),
    T(883, 274.7, "COLOR-1"), T(906.4, 274.7, "GRAY"), T(919, 274.7, "VOLUME"), T(938, 274.7, vol), T(943.7, 274.7, "m³"),
    T(883, 270.5, "COLOR-2"), T(906.6, 270.5, "---"), T(919, 270.6, "VOLUME"), T(943.7, 270.6, "m³"),
    T(883, 266.4, "CEMENT TYPE :-"), T(898.9, 266.4, "O.P.C"),
    T(883, 262.2, "CONCRETE STRENGTH:    fc  ="), T(910.4, 262.2, "35"), T(914.2, 262.2, "MPa @ 28 days"),
    T(904.9, 259.7, "fci  ="), T(910.7, 259.7, "20"), T(914.3, 259.7, "MPa @ Stripping"),
    T(905.4, 257.3, "\\pxql;COVER ^I^I^I:", true), T(913.7, 255.8, "25mm"), T(918.8, 255.8, "MINIMUM"),
    T(883, 251.6, "REINFORCEMENT BARS        :"), T(913.9, 251.6, "ASTM  A  615 GRADE 60"),
    T(883, 247.4, "REINFORCEMENT MESH       :"), T(914, 247.4, "ASTM  A  1064 or BS4483"),
    T(897.6, 238.6, "MATERIAL CATALOGUE :-", true, 2),
    T(885.8, 234.2, "ITEM", true, 1.8), T(912.4, 234.2, "DESCRIPTION", true, 1.8), T(937.2, 234.2, "QTY.", true, 1.8), T(944.3, 234.2, "UNIT", true, 1.8),
    // Descriptions and item numbers are MTEXT; quantities and units are TEXT set 1.5 lower.
    T(907.5, 230, "\\pxql;LIFTING STRANDS 2Ø12.5mm", true), T(885.8, 230, "1", true, 1.25), T(936.2, 228.5, "4"), T(942.3, 228.4, "PCS."),
    T(909, 221.6, "TIES PDM 150, (10*3130, 2*2730)", true), T(886, 221.5, "3", true, 1.25), T(936.2, 220.1, "15"), T(942.3, 220.1, "PCS."), T(944.3, 221.6, "PCS.", true),
    T(907.5, 213.5, "\\pxql;INSULATION", true), T(886, 213.4, "4", true, 1.25), T(935.7, 212, "9.00"), T(943, 212, "M²", false, 1.65),
    T(906, 205, "LEGENDS, FINISHES & ABBREVIATIONS :-", true, 2),
  ];
}

export const SHEET_FRAME: [number, number, number, number] = [525, 0, 950, 297];

/** A product sheet (V2C-style layout, made-up numbers) as a DXF: one paper layout, a frame and, optionally, a stated unit. */
export function productDxf(dwg = "ZT-IPL-7001", rev = "C", o: ProductOptions & { insunits?: number } = {}): string {
  return dxfOf({ insunits: o.insunits, layouts: [{ name: "ZT-A3", paper: [297, 420] }], texts: { "ZT-A3": [...specification(o), ...titleBlock(dwg, rev)] }, frames: { "ZT-A3": SHEET_FRAME } });
}

/** The rebar sheet: a bending schedule table in model space (weights not stored, as in a real one) and mesh notes beside the drawing. */
export function rebarDxf(dwg = "ZT-IPL-7001R", rev = "B", insunits = 4): string {
  const head = ["MARK", "DIA.", "QTY", "LENGTH", "UNIT WT", "WEIGHT", "BENDING SHAPE", "A", "B", "C", "D"];
  const row = (mark: string, dia: number, qty: number, a: number, b: number, c: number, d: number): string[] => [mark, String(dia), String(qty), "", "", "", "", String(a), String(b), String(c), String(d)];
  return dxfOf({
    insunits, layouts: [{ name: "ZT-A3", paper: [297, 420] }],
    texts: {
      "ZT-A3": titleBlock(dwg, rev).filter((t) => !/^(CLIENT|PROJECT|DRAWING)/.test(t.s)),
      Model: [T(100, 100, "Ø10@200\\PA393 WWM", true, 80), T(300, 100, "Ø6@200\\PA252 WWM", true, 80), T(500, 100, "Ø10@200\\PA393 WWM", true, 80)],
    },
    frames: { "ZT-A3": SHEET_FRAME },
    tables: [{
      layout: "Model", at: [0, 500],
      rows: [["REBAR BENDING SCHEDULE", ...Array(10).fill("")], head, row("1", 12, 2, 300, 3260, 300, 650), row("2", 12, 4, 300, 7735, 300, 0), row("2a", 10, 2, 300, 7735, 300, 0), row("3", 16, 4, 3260, 300, 300, 0), row("4", 6, 56, 300, 175, 300, 0), ["", ...Array(10).fill("")], ["REBAR TOTAL WEIGHT:", ...Array(10).fill("")]],
    }],
    blocks: [{ name: "BS_TEST_SHAPES", texts: ["Tot.No", "No.b.e", "WEIGHT"] }],
  });
}
