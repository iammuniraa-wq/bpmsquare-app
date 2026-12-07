// Writes the synthetic DXF fixtures of the CAD reader (docs/design/pcbs-cad-extraction.md, slice 0) into src/lib/cad/__fixtures__/.
// ALL DATA IS MADE UP (ZTEST): no client file is used. Run: node scripts/gen-cad-fixtures.mjs
// The shop drawing is ASCII DXF in the R2013 (AC1027) style: handles in group 5, subclass markers in 100, layouts in OBJECTS.
// Expected numbers (asserted in src/lib/cad/dxf/reader.test.ts) are noted next to the entities that produce them.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "lib", "cad", "__fixtures__");
mkdirSync(OUT, { recursive: true });

let hex = 0x100;
const h = () => (hex++).toString(16).toUpperCase();

class Dxf {
  constructor() { this.out = []; }
  p(code, val) { this.out.push(String(code), String(val)); return this; }
  rec(type, pairs = []) { this.p(0, type); for (const [c, v] of pairs) this.p(c, v); return this; }
  text() { return this.out.join("\n") + "\n"; }
}

// Common entity head: type, handle, layer (and paper space / layout when given).
function head(d, type, layer, o = {}) {
  d.p(0, type).p(5, o.handle ?? h());
  if (o.paper) d.p(67, 1).p(410, o.layout);
  d.p(100, "AcDbEntity").p(8, layer);
}

function lwpoly(d, layer, pts, o = {}) {
  head(d, "LWPOLYLINE", layer, o);
  d.p(100, "AcDbPolyline").p(90, o.declared ?? pts.length).p(70, o.closed ? 1 : 0);
  for (const [x, y, b] of pts) { d.p(10, x).p(20, y); if (b) d.p(42, b); }
}

function line(d, layer, a, b, o = {}) { head(d, "LINE", layer, o); d.p(100, "AcDbLine").p(10, a[0]).p(20, a[1]).p(30, 0).p(11, b[0]).p(21, b[1]).p(31, 0); }
function text(d, layer, at, s, o = {}) { head(d, "TEXT", layer, o); d.p(100, "AcDbText").p(10, at[0]).p(20, at[1]).p(30, 0).p(40, o.height ?? 100).p(1, s).p(100, "AcDbText"); }
function mtext(d, layer, at, raw, o = {}) {
  head(d, "MTEXT", layer, o);
  d.p(100, "AcDbMText").p(10, at[0]).p(20, at[1]).p(30, 0).p(40, o.height ?? 100).p(41, 4000);
  // A long MTEXT is stored in chunks: group 3 for every chunk but the last, which is group 1.
  const size = o.chunk ?? 250;
  const chunks = []; for (let i = 0; i < raw.length; i += size) chunks.push(raw.slice(i, i + size));
  chunks.slice(0, -1).forEach((c) => d.p(3, c));
  d.p(1, chunks[chunks.length - 1] ?? "");
}
function dim(d, layer, o) {
  head(d, "DIMENSION", layer, o);
  d.p(100, "AcDbDimension").p(2, o.block ?? "*D1").p(10, o.def?.[0] ?? 0).p(20, o.def?.[1] ?? 0).p(30, 0).p(11, o.mid?.[0] ?? 0).p(21, o.mid?.[1] ?? 0).p(31, 0).p(70, o.type ?? 0);
  if (o.override !== undefined) d.p(1, o.override);
  d.p(100, "AcDbAlignedDimension");
  if (o.p13) d.p(13, o.p13[0]).p(23, o.p13[1]).p(33, 0);
  if (o.p14) d.p(14, o.p14[0]).p(24, o.p14[1]).p(34, 0);
  d.p(100, "AcDbRotatedDimension");
  if (o.measured !== undefined) d.p(42, o.measured);
}
function insert(d, block, layer, at, attribs, o = {}) {
  head(d, "INSERT", layer, o);
  d.p(100, "AcDbBlockReference");
  if (attribs) d.p(66, 1);
  d.p(2, block).p(10, at[0]).p(20, at[1]).p(30, 0);
  if (o.cols) d.p(70, o.cols).p(71, o.rows);
  if (attribs) {
    for (const [tag, value, invisible] of attribs) {
      d.p(0, "ATTRIB").p(5, h()); if (o.paper) d.p(67, 1).p(410, o.layout);
      d.p(100, "AcDbEntity").p(8, layer).p(100, "AcDbText").p(10, at[0] + 10).p(20, at[1] + 10).p(30, 0).p(40, 50).p(1, value).p(100, "AcDbAttribute").p(2, tag).p(70, invisible ? 1 : 0);
    }
    d.p(0, "SEQEND").p(5, h()).p(8, layer);
  }
}

function header(d, o = {}) {
  d.p(0, "SECTION").p(2, "HEADER");
  d.p(9, "$ACADVER").p(1, "AC1027");
  d.p(9, "$DWGCODEPAGE").p(3, "ANSI_1252");
  d.p(9, "$INSBASE").p(10, 0).p(20, 0).p(30, 0);
  d.p(9, "$EXTMIN").p(10, 0).p(20, 0).p(30, 0);
  d.p(9, "$EXTMAX").p(10, 12000).p(20, 8000).p(30, 0);
  d.p(9, "$MEASUREMENT").p(70, 1);
  if (o.units !== false) d.p(9, "$INSUNITS").p(70, o.units ?? 4);
  d.p(0, "ENDSEC");
}

function layerRec(d, name, colour, flags = 0, lt = "Continuous") { d.p(0, "LAYER").p(5, h()).p(100, "AcDbSymbolTableRecord").p(100, "AcDbLayerTableRecord").p(2, name).p(70, flags).p(62, colour).p(6, lt); }

// ── The shop drawing ────────────────────────────────────────────────────────────────────────────────────────────────

function shopDrawing() {
  hex = 0x100;
  const d = new Dxf();
  d.p(999, "ZTEST synthetic shop drawing: made-up data for the reader tests");
  header(d);
  d.p(0, "SECTION").p(2, "CLASSES").p(0, "ENDSEC");

  d.p(0, "SECTION").p(2, "TABLES");
  d.p(0, "TABLE").p(2, "LTYPE").p(70, 1).p(0, "LTYPE").p(5, h()).p(2, "Continuous").p(70, 0).p(0, "ENDTAB");
  d.p(0, "TABLE").p(2, "STYLE").p(70, 1).p(0, "STYLE").p(5, h()).p(2, "Standard").p(70, 0).p(0, "ENDTAB");
  d.p(0, "TABLE").p(2, "LAYER").p(70, 8);
  layerRec(d, "0", 7);
  layerRec(d, "PC-TAG", 3);
  layerRec(d, "PC-OUTLINE", 1);
  layerRec(d, "PC-DIM", 5);
  layerRec(d, "TITLE", 7);
  layerRec(d, "SCHEDULE", 2);
  layerRec(d, "PC-HIDDEN", -8, 1);   // off and frozen
  layerRec(d, "PC-LOCKED", 4, 4);
  d.p(0, "ENDTAB");
  d.p(0, "TABLE").p(2, "BLOCK_RECORD").p(70, 6);
  for (const [handle, name] of [["1F", "*Model_Space"], ["1B", "*Paper_Space"], ["1C", "*Paper_Space0"], ["2A", "ELEM_TAG"], ["2B", "TITLEBLK"], ["2C", "ZXREF"], ["2D", "ZSYMBOL"]]) {
    d.p(0, "BLOCK_RECORD").p(5, handle).p(100, "AcDbSymbolTableRecord").p(100, "AcDbBlockTableRecord").p(2, name);
  }
  d.p(0, "ENDTAB");
  d.p(0, "ENDSEC");

  d.p(0, "SECTION").p(2, "BLOCKS");
  const block = (name, layer, body, flags = 0, path) => {
    d.p(0, "BLOCK").p(5, h()).p(100, "AcDbEntity").p(8, layer).p(100, "AcDbBlockBegin").p(2, name).p(70, flags).p(10, 0).p(20, 0).p(30, 0).p(3, name);
    if (path) d.p(1, path);
    body?.();
    d.p(0, "ENDBLK").p(5, h()).p(100, "AcDbEntity").p(8, layer).p(100, "AcDbBlockEnd");
  };
  block("*Model_Space", "0");
  block("*Paper_Space", "0");
  // The second layout's own paper space block holds its entities (the layout name comes from the LAYOUT object, not from this block).
  block("*Paper_Space0", "0", () => { text(d, "TITLE", [100, 100], "DETAIL 1 SECTION A-A", { height: 6 }); });
  block("ELEM_TAG", "PC-TAG", () => {
    for (const [tag, prompt] of [["MARK", "Mark"], ["TYPE", "Type"], ["PIECES", "Pieces"], ["VOLUME", "Volume m3"], ["WEIGHT", "Weight t"]]) {
      head(d, "ATTDEF", "PC-TAG"); d.p(100, "AcDbText").p(10, 0).p(20, 0).p(30, 0).p(40, 50).p(1, "").p(100, "AcDbAttributeDefinition").p(3, prompt).p(2, tag).p(70, 0);
    }
    text(d, "PC-TAG", [0, -80], "ELEMENT TAG", { height: 30 });
  });
  block("TITLEBLK", "TITLE", () => {
    for (const tag of ["DWG_NO", "REV", "DATE", "PROJECT", "SCALE", "TITLE", "SHEET", "DRAWN_BY"]) {
      head(d, "ATTDEF", "TITLE"); d.p(100, "AcDbText").p(10, 0).p(20, 0).p(30, 0).p(40, 5).p(1, "").p(100, "AcDbAttributeDefinition").p(3, tag).p(2, tag).p(70, 0);
    }
    text(d, "TITLE", [0, 0], "BPMSQUARE ZTEST PRECAST", { height: 5 });
  });
  block("ZXREF", "0", null, 4, "..\\xrefs\\ZTEST-STRUCT.dwg");
  block("ZSYMBOL", "PC-TAG", () => { line(d, "PC-TAG", [0, 0], [10, 10]); });
  block("*D1", "PC-DIM", () => { line(d, "PC-DIM", [0, 0], [6000, 0]); });
  d.p(0, "ENDSEC");

  d.p(0, "SECTION").p(2, "ENTITIES");
  // Element tags: four inserts of ELEM_TAG with attributes (one with a hidden attribute).
  insert(d, "ELEM_TAG", "PC-TAG", [1000, 1000], [["MARK", "ZT-IPL-9101"], ["TYPE", "IPL"], ["PIECES", "4"], ["VOLUME", "2.18"], ["WEIGHT", "5.45"]], { handle: "A101" });
  insert(d, "ELEM_TAG", "PC-TAG", [3000, 1000], [["MARK", "ZT-IPL-9102"], ["TYPE", "IPL"], ["PIECES", "2"], ["VOLUME", "1.64"], ["WEIGHT", "4.10"]]);
  insert(d, "ELEM_TAG", "PC-TAG", [5000, 1000], [["MARK", "ZT-HCS-9201"], ["TYPE", "HCS"], ["PIECES", "12"], ["VOLUME", "1.32"], ["WEIGHT", "3.30"], ["INTERNAL_NOTE", "check cores", true]]);
  insert(d, "ELEM_TAG", "PC-TAG", [7000, 1000], [["MARK", "ZT-COL-9301"], ["TYPE", "COL"], ["PIECES", "6"], ["VOLUME", "0.96"], ["WEIGHT", "2.40"]]);
  // Plain block inserts: 3 single, plus one 2 x 3 array = 9 placed.
  for (let i = 0; i < 3; i++) insert(d, "ZSYMBOL", "PC-TAG", [100 * i, 4000]);
  insert(d, "ZSYMBOL", "PC-TAG", [100, 5000], null, { cols: 2, rows: 3 });
  // The xref
  insert(d, "ZXREF", "0", [0, 0]);

  // Outlines (PC-OUTLINE). Units are millimetres ($INSUNITS 4).
  lwpoly(d, "PC-OUTLINE", [[0, 0], [6000, 0], [6000, 1200], [0, 1200]], { closed: true, handle: "B201" });            // 7.2 m2, 14.4 m
  lwpoly(d, "PC-OUTLINE", [[0, 2000], [6000, 2000], [6000, 3200], [0, 3200]], { closed: true });                      // 7.2 m2, 14.4 m
  lwpoly(d, "PC-OUTLINE", [[8000, 0], [11000, 0], [11000, 300], [8000, 300]], { closed: true });                      // 0.9 m2, 6.6 m
  lwpoly(d, "PC-OUTLINE", [[0, 6000, 1], [1000, 6000, 1]], { closed: true, handle: "B204" });                         // two semicircles = a circle of diameter 1000: 0.785398 m2, 3.141593 m
  lwpoly(d, "PC-OUTLINE", [[0, 7000], [2000, 7000], [3000, 7500]], { closed: false });                                // open: 2000 + sqrt(1000^2 + 500^2) = 3118.034 mm
  lwpoly(d, "PC-OUTLINE", [[5000, 6000], [6000, 6000], [6000, 7000], [5000, 7000], [5000, 6000]], { closed: false, handle: "B206" }); // not flagged closed, first = last: medium, 1.0 m2
  lwpoly(d, "PC-OUTLINE", [[9000, 6000], [9500, 6000], [9500, 6500]], { closed: true, declared: 4 });                 // declares 4 vertices, has 3: low
  // An old-style POLYLINE with VERTEX records, closed: 2000 x 500 = 1.0 m2
  head(d, "POLYLINE", "PC-OUTLINE", { handle: "B207" });
  d.p(100, "AcDb2dPolyline").p(66, 1).p(10, 0).p(20, 0).p(30, 0).p(70, 1);
  for (const [x, y] of [[0, 9000], [2000, 9000], [2000, 9500], [0, 9500]]) { d.p(0, "VERTEX").p(5, h()).p(8, "PC-OUTLINE").p(100, "AcDbVertex").p(10, x).p(20, y).p(30, 0).p(70, 0); }
  d.p(0, "SEQEND").p(5, h()).p(8, "PC-OUTLINE");
  line(d, "PC-OUTLINE", [0, 0], [1000, 0]); line(d, "PC-OUTLINE", [0, 0], [0, 2000]); line(d, "PC-OUTLINE", [0, 0], [3000, 0]);   // 6000 mm of lines
  head(d, "CIRCLE", "PC-OUTLINE"); d.p(100, "AcDbCircle").p(10, 500).p(20, 500).p(30, 0).p(40, 100);              // area 0.0314159 m2
  head(d, "ARC", "PC-OUTLINE"); d.p(100, "AcDbCircle").p(10, 0).p(20, 0).p(30, 0).p(40, 1000).p(100, "AcDbArc").p(50, 0).p(51, 90); // 1570.796 mm

  // Text
  text(d, "PC-TAG", [1000, 1800], "ZT-IPL-9101", { handle: "C301" });
  text(d, "PC-TAG", [1000, 1900], "%%c20 @ 150 T&B");
  text(d, "PC-TAG", [1000, 2000], "");
  mtext(d, "PC-TAG", [500, 3500], "{\\fArial|b0|i0|c0|p34;GENERAL NOTES:}\\P1. All dimensions in mm.\\P2. Concrete C\\S40/50;\\P3. Cover 25 mm\\~min.", { handle: "C302" });
  mtext(d, "PC-TAG", [500, 4500], "LONG NOTE " + "x".repeat(300) + " END", { chunk: 120 });

  // Dimensions: measured value, an override, an override that keeps the measurement with <>, a radius, an angle, and one with no stored measurement.
  dim(d, "PC-DIM", { handle: "D401", def: [0, 1500], mid: [3000, 1500], type: 0, measured: 6000, p13: [0, 0], p14: [6000, 0] });
  dim(d, "PC-DIM", { type: 0, measured: 6000, override: "6000 TYP." });
  dim(d, "PC-DIM", { type: 1, measured: 3000, override: "<> MIN" });
  dim(d, "PC-DIM", { type: 4, measured: 100 });
  dim(d, "PC-DIM", { type: 2, measured: 1.5708 });
  dim(d, "PC-DIM", { type: 1, p13: [0, 0], p14: [3000, 4000] });                                                  // no 42: computed 5000

  // ACAD_TABLE, 3 x 3. Each cell starts at group 171 and carries its text in 302 (a formatted cell in 303 chunks + 302).
  head(d, "ACAD_TABLE", "SCHEDULE", { handle: "E501" });
  d.p(100, "AcDbBlockReference").p(2, "*T1").p(10, 9000).p(20, 4000).p(30, 0).p(100, "AcDbTable").p(91, 3).p(92, 3);
  const cell = (t, formatted) => { d.p(171, 1).p(173, 0).p(175, 1).p(176, 1).p(91, 1); if (formatted) { d.p(303, "{\\fArial|b1;"); d.p(302, `${t}}`); } else d.p(302, t); d.p(300, ""); };
  ["Mark", "Pieces", "Weight t"].forEach((t, i) => cell(t, i === 0));
  ["ZT-IPL-9101", "4", "5.45"].forEach((t) => cell(t));
  ["ZT-IPL-9102", "2", "4.10"].forEach((t) => cell(t));

  // An exploded schedule: a 3 x 3 text grid and 5 lines on a layer named SCHEDULE (grid not rebuilt in slice 1)
  const gx = [0, 1500, 3000], gy = [11000, 10800, 10600];
  for (const y of gy) for (const x of gx) text(d, "SCHEDULE", [x, y], `r${y}c${x}`, { height: 80 });
  text(d, "SCHEDULE", [0, 10400], "TOTAL", { height: 80 });
  for (const y of [10500, 10700, 10900, 11100]) line(d, "SCHEDULE", [0, y], [4500, y]);
  line(d, "SCHEDULE", [0, 10500], [0, 11100]);

  // Entities that are counted only, not read, or deliberately unsupported
  for (const t of ["HATCH", "HATCH", "SPLINE", "POINT", "ELLIPSE"]) { head(d, t, "PC-OUTLINE"); d.p(10, 0).p(20, 0).p(30, 0); }
  head(d, "3DSOLID", "PC-OUTLINE", { handle: "F601" }); d.p(100, "AcDbModelerGeometry").p(70, 1).p(1, "ACIS DATA");
  head(d, "3DSOLID", "PC-OUTLINE"); d.p(100, "AcDbModelerGeometry").p(70, 1).p(1, "ACIS DATA");
  head(d, "ACAD_PROXY_ENTITY", "PC-OUTLINE", { handle: "F602" }); d.p(90, 498).p(91, 500);
  head(d, "AEC_WALL", "PC-OUTLINE"); d.p(90, 1);
  head(d, "FOOBAR", "PC-OUTLINE");

  // Paper space of layout "A1-SHEET": the title block, a border and two viewports
  insert(d, "TITLEBLK", "TITLE", [20, 20], [["DWG_NO", "ZT-SHOP-0001"], ["REV", "B"], ["DATE", "2026-11-30"], ["PROJECT", "ZTEST Precast Plant"], ["SCALE", "1:50"], ["TITLE", "Ground floor slab layout"], ["SHEET", "1 of 1"], ["DRAWN_BY", "ZT"]], { paper: true, layout: "A1-SHEET", handle: "G701" });
  for (const [a, b] of [[[0, 0], [841, 0]], [[841, 0], [841, 594]], [[841, 594], [0, 594]], [[0, 594], [0, 0]]]) line(d, "TITLE", a, b, { paper: true, layout: "A1-SHEET" });
  const vp = (id, o = {}) => { head(d, "VIEWPORT", "0", { paper: true, layout: "A1-SHEET", ...o }); d.p(100, "AcDbViewport").p(10, 420).p(20, 297).p(30, 0).p(40, id === 1 ? 841 : 800).p(41, id === 1 ? 594 : 500).p(68, 1).p(69, id).p(12, 6000).p(22, 4000).p(45, id === 1 ? 29700 : 25000); };
  vp(1); vp(2, { handle: "H801" });
  d.p(0, "ENDSEC");

  d.p(0, "SECTION").p(2, "OBJECTS");
  d.p(0, "DICTIONARY").p(5, "C").p(100, "AcDbDictionary").p(3, "ACAD_LAYOUT").p(350, "1A");
  d.p(0, "LAYOUT").p(5, "1E").p(330, "1A").p(100, "AcDbPlotSettings").p(4, "").p(44, 0).p(45, 0).p(100, "AcDbLayout").p(1, "Model").p(70, 1).p(71, 0).p(330, "1F");
  d.p(0, "LAYOUT").p(5, "22").p(330, "1A").p(100, "AcDbPlotSettings").p(4, "ISO_A1_(841.00_x_594.00_MM)").p(44, 841).p(45, 594).p(100, "AcDbLayout").p(1, "A1-SHEET").p(70, 1).p(71, 1).p(330, "1B");
  d.p(0, "LAYOUT").p(5, "23").p(330, "1A").p(100, "AcDbPlotSettings").p(4, "ISO_A3_(420.00_x_297.00_MM)").p(44, 420).p(45, 297).p(100, "AcDbLayout").p(1, "A3-DETAIL").p(70, 1).p(71, 2).p(330, "1C");
  d.p(0, "XRECORD").p(5, h()).p(100, "AcDbXrecord");
  d.p(0, "ENDSEC");
  d.p(0, "EOF");
  return d.text();
}


// ── The geometry drawing (slice 2): blocks, nested and mirrored inserts, arrays, bulges, hatch, ellipse, a layout ────────────────────────
// Expected numbers (asserted in src/lib/cad/dxf/drawing.test.ts) are noted next to the entities that produce them. Millimetres.

function geometryDrawing() {
  hex = 0x100;
  const d = new Dxf();
  header(d);
  d.p(0, "SECTION").p(2, "TABLES");
  d.p(0, "TABLE").p(2, "LAYER").p(70, 5);
  layerRec(d, "0", 7);
  layerRec(d, "WALL", 1);
  layerRec(d, "HIDDEN", -3);
  layerRec(d, "FRZ", 5, 1);
  layerRec(d, "TRUE", 7);
  d.out.splice(d.out.length - 2, 0, "420", String(0x2040ff));
  d.p(0, "ENDTAB");
  d.p(0, "TABLE").p(2, "BLOCK_RECORD").p(70, 3);
  for (const [handle, name] of [["1F", "*Model_Space"], ["1B", "*Paper_Space"]]) d.p(0, "BLOCK_RECORD").p(5, handle).p(100, "AcDbSymbolTableRecord").p(100, "AcDbBlockTableRecord").p(2, name);
  d.p(0, "ENDTAB");
  d.p(0, "ENDSEC");

  d.p(0, "SECTION").p(2, "BLOCKS");
  const block = (name, base, body) => {
    d.p(0, "BLOCK").p(5, h()).p(100, "AcDbEntity").p(8, "0").p(100, "AcDbBlockBegin").p(2, name).p(70, 0).p(10, base[0]).p(20, base[1]).p(30, 0).p(3, name);
    body();
    d.p(0, "ENDBLK").p(5, h()).p(100, "AcDbEntity").p(8, "0").p(100, "AcDbBlockEnd");
  };
  block("*Model_Space", [0, 0], () => {});
  block("*Paper_Space", [0, 0], () => {});
  block("UNIT", [0, 0], () => {
    line(d, "0", [0, 0], [100, 0]);                                                   // follows its insert's layer
    head(d, "CIRCLE", "0"); d.p(100, "AcDbCircle").p(10, 50).p(20, 50).p(30, 0).p(40, 10);
    head(d, "ARC", "WALL"); d.p(100, "AcDbCircle").p(10, 0).p(20, 0).p(30, 0).p(40, 50).p(100, "AcDbArc").p(50, 0).p(51, 90);
    text(d, "0", [10, 10], "U", { height: 5 });
    lwpoly(d, "0", [[0, 0, 1], [100, 0]], { closed: false });                       // a semicircle below the x axis: through (50, -50)
  });
  block("OUTER", [0, 0], () => { insert(d, "UNIT", "0", [200, 0]); line(d, "0", [0, 0], [0, 100]); });
  block("BASED", [50, 50], () => { line(d, "0", [50, 50], [150, 50]); });
  block("LOOP", [0, 0], () => { insert(d, "LOOP", "0", [10, 0]); line(d, "0", [0, 0], [1, 0]); });
  block("*D1", [0, 0], () => { line(d, "WALL", [0, 1000], [5000, 1000]); });
  d.p(0, "ENDSEC");

  d.p(0, "SECTION").p(2, "ENTITIES");
  const ins = (name, layer, at, o = {}) => {
    head(d, "INSERT", layer, o);
    d.p(100, "AcDbBlockReference").p(2, name).p(10, at[0]).p(20, at[1]).p(30, 0);
    if (o.sx !== undefined) d.p(41, o.sx);
    if (o.sy !== undefined) d.p(42, o.sy);
    if (o.rot !== undefined) d.p(50, o.rot);
    if (o.cols) d.p(70, o.cols).p(71, o.rows).p(44, o.dx).p(45, o.dy);
  };
  ins("UNIT", "WALL", [1000, 2000], { handle: "I1", sx: 2, sy: 2, rot: 90 });   // line (1000,2000)-(1000,2200); circle (900,2100) r 20 on WALL
  ins("OUTER", "WALL", [0, 3000], { handle: "I2" });                           // UNIT at (200,3000), plus a line (0,3000)-(0,3100)
  ins("UNIT", "WALL", [0, 5000], { handle: "I3", cols: 2, rows: 2, dx: 300, dy: 300 }); // 4 copies at (0|300, 5000|5300)
  ins("BASED", "WALL", [1000, 1000], { handle: "I4" });                        // line (1000,1000)-(1100,1000)
  ins("UNIT", "WALL", [3000, 0], { handle: "I5", sx: -1, sy: 1 });             // mirrored: the arc becomes 90 to 180
  ins("UNIT", "WALL", [0, 8000], { handle: "I6", sx: 2, sy: 1 });              // the circle turns into a polyline
  ins("LOOP", "WALL", [0, 9000], { handle: "I7" });                            // calls itself: stops at the depth limit
  ins("NOSUCH", "WALL", [0, 9500], { handle: "I8" });                          // a block that is not defined draws nothing
  dim(d, "WALL", { handle: "D1", block: "*D1", def: [0, 1000], mid: [2500, 1000], type: 0, measured: 5000, p13: [0, 0], p14: [5000, 0] });
  dim(d, "WALL", { handle: "D2", block: "*Dgone", def: [0, 7000], mid: [1500, 7000], type: 0, measured: 3000, p13: [0, 6500], p14: [3000, 6500] }); // no block: line and text from the points
  lwpoly(d, "WALL", [[10000, 0, 1], [10100, 0, 1]], { closed: true, handle: "P1" });
  lwpoly(d, "HIDDEN", [[0, 0], [10, 0], [10, 10]], { closed: false, handle: "P2" });
  lwpoly(d, "FRZ", [[0, 0], [20, 0], [20, 20]], { closed: false, handle: "P3" });
  lwpoly(d, "TRUE", [[0, 0], [30, 0], [30, 30]], { closed: false, handle: "P4" });
  head(d, "ELLIPSE", "WALL", { handle: "E1" }); d.p(100, "AcDbEllipse").p(10, 6000).p(20, 6000).p(30, 0).p(11, 1000).p(21, 0).p(31, 0).p(40, 0.5).p(41, 0).p(42, 6.283185307179586);
  head(d, "HATCH", "WALL", { handle: "H1" });
  d.p(100, "AcDbHatch").p(10, 0).p(20, 0).p(30, 0).p(210, 0).p(220, 0).p(230, 1).p(2, "SOLID").p(70, 1).p(71, 0).p(91, 1)
    .p(92, 3).p(72, 0).p(73, 1).p(93, 4).p(10, 7000).p(20, 0).p(10, 7500).p(20, 0).p(10, 7500).p(20, 500).p(10, 7000).p(20, 500).p(97, 0).p(75, 1).p(76, 1).p(98, 0);
  head(d, "SOLID", "WALL", { handle: "S1" }); d.p(100, "AcDbTrace").p(10, 0).p(20, 0).p(30, 0).p(11, 100).p(21, 0).p(31, 0).p(12, 0).p(22, 50).p(32, 0).p(13, 100).p(23, 50).p(33, 0);
  text(d, "WALL", [500, 500], "TAG-1", { handle: "T1", height: 40 });
  head(d, "MTEXT", "WALL", { handle: "M1" }); d.p(100, "AcDbMText").p(10, 500).p(20, 900).p(30, 0).p(40, 40).p(41, 2000).p(71, 2).p(1, "LINE ONE\\PLINE TWO");
  // Paper space of layout SHEET: a frame, a viewport and the whole-sheet viewport
  line(d, "0", [0, 0], [420, 0], { paper: true, layout: "SHEET", handle: "L1" });
  const vp = (id, o = {}) => { head(d, "VIEWPORT", "0", { paper: true, layout: "SHEET", ...o }); d.p(100, "AcDbViewport").p(10, 210).p(20, 148).p(30, 0).p(40, id === 1 ? 420 : 300).p(41, id === 1 ? 297 : 200).p(68, 1).p(69, id).p(12, 3000).p(22, 3000).p(45, 20000); };
  vp(1); vp(2, { handle: "V2" });
  d.p(0, "ENDSEC");

  d.p(0, "SECTION").p(2, "OBJECTS");
  d.p(0, "DICTIONARY").p(5, "C").p(100, "AcDbDictionary").p(3, "ACAD_LAYOUT").p(350, "1A");
  d.p(0, "LAYOUT").p(5, "1E").p(330, "1A").p(100, "AcDbPlotSettings").p(4, "").p(44, 0).p(45, 0).p(100, "AcDbLayout").p(1, "Model").p(70, 1).p(71, 0).p(330, "1F");
  d.p(0, "LAYOUT").p(5, "22").p(330, "1A").p(100, "AcDbPlotSettings").p(4, "ISO_A3_(420.00_x_297.00_MM)").p(44, 420).p(45, 297).p(100, "AcDbLayout").p(1, "SHEET").p(70, 1).p(71, 1).p(330, "1B");
  d.p(0, "ENDSEC");
  d.p(0, "EOF");
  return d.text();
}

// ── Smaller fixtures ────────────────────────────────────────────────────────────────────────────────────────────────

function noUnits() {
  hex = 0x100;
  const d = new Dxf();
  header(d, { units: false });
  d.p(0, "SECTION").p(2, "TABLES").p(0, "TABLE").p(2, "LAYER").p(70, 1); layerRec(d, "A-WALL", 1); d.p(0, "ENDTAB").p(0, "ENDSEC");
  d.p(0, "SECTION").p(2, "ENTITIES");
  lwpoly(d, "A-WALL", [[0, 0], [1000, 0], [1000, 500], [0, 500]], { closed: true });                                 // 0.5 m2 if millimetres
  d.p(0, "ENDSEC").p(0, "EOF");
  return d.text();
}

function metres() {
  hex = 0x100;
  const d = new Dxf();
  header(d, { units: 6 });
  d.p(0, "SECTION").p(2, "ENTITIES");
  lwpoly(d, "A-SLAB", [[0, 0], [6, 0], [6, 1.2], [0, 1.2]], { closed: true });                                       // 7.2 m2
  d.p(0, "ENDSEC").p(0, "EOF");
  return d.text();
}

function badCode() {
  const d = new Dxf();
  header(d);
  d.p(0, "SECTION").p(2, "ENTITIES");
  line(d, "0", [0, 0], [1000, 0]);
  d.out.push("HELLO", "WORLD");
  return d.text();
}

const write = (name, content, encoding) => writeFileSync(join(OUT, name), content, encoding);

const shop = shopDrawing();
write("shop-drawing.dxf", shop);
write("geometry.dxf", geometryDrawing());
write("shop-drawing-crlf.dxf", shop.replace(/\n/g, "\r\n"));
// Cut in the middle of an entity, after the title block: no EOF, ends on a half pair.
const cutAt = shop.indexOf("ZT-COL-9301");
write("truncated.dxf", shop.slice(0, cutAt) + "\n1");
write("no-units.dxf", noUnits());
write("metres.dxf", metres());
write("bad-code.dxf", badCode());
write("not-a-dxf.dxf", "This is a text file called .dxf but it is not a drawing.\nNothing here.\n");
write("binary.dxf", Buffer.concat([Buffer.from("AutoCAD Binary DXF\r\n\x1a\x00", "latin1"), Buffer.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])]));
write("drawing.dwg", Buffer.concat([Buffer.from("AC1027", "latin1"), Buffer.alloc(64)]));
write("model.rvt", Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(64)]));
console.log("fixtures written to", OUT);
