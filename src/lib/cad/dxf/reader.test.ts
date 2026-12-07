import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { readDxf } from "./reader";
import { mtextToPlain, textToPlain } from "./mtext";
import { polyMetrics } from "./geometry";
import { resolveUnits } from "./units";
import { tokenize } from "./tokenizer";
import { titleFieldOf } from "./titleBlock";
import { cadKindOfName, sniffCad } from "../sniff";
import { ROW_LIMITS } from "../limits";
import type { ExtractItem, ReadOutcome } from "../types";

// The DXF reader on the synthetic ZTEST fixtures (scripts/gen-cad-fixtures.mjs): entity counts, attributes, MTEXT, dimensions, tables,
// areas, units, the "not read" accounting and the failure paths. The fixtures hold made-up data only.

const fx = (name: string) => new Uint8Array(readFileSync(path.resolve(__dirname, "../__fixtures__", name)));
function ok(o: ReadOutcome) { if (!o.ok) throw new Error(o.message); return o; }
const rows = (o: ReadOutcome, group: string): ExtractItem[] => ok(o).items.filter((i) => i.group === group);
const shop = ok(readDxf(fx("shop-drawing.dxf")));

describe("the shop drawing: what it says about itself", () => {
  it("reads the header: version, units, extents", () => {
    expect(shop.header).toMatchObject({ version: "AC1027", versionName: "AutoCAD 2013", measurement: 1, extents: [0, 0, 12000, 8000], codepage: "ANSI_1252" });
    expect(shop.header.units).toMatchObject({ code: 4, name: "millimetres", metresPerUnit: 0.001, assumed: false });
    expect(shop.partial).toBe(false);
    expect(shop.warnings).toEqual([]);
  });

  it("accounts for every entity: read + counted + not read = found, per type and in total", () => {
    const c = shop.coverage;
    expect(c.read + c.counted + c.notRead).toBe(c.total);
    for (const [type, t] of Object.entries(c.byType)) expect(t.read + t.counted + t.notRead, type).toBe(t.found);
    expect(c.total).toBe(96);
    expect(c.byType.INSERT).toMatchObject({ found: 10, read: 9, notRead: 1 });
    expect(c.byType.ATTRIB.found).toBe(29);
    expect(c.byType.LWPOLYLINE.found).toBe(7);
    expect(c.byType.MTEXT.found).toBe(2);
    expect(c.byType.DIMENSION.found).toBe(6);
    expect(c.byType.ACAD_TABLE.found).toBe(1);
  });

  it("group counts in the coverage equal the rows", () => {
    const g = shop.coverage.groups;
    for (const [name, n] of Object.entries(g)) expect(shop.items.filter((i) => i.group === name).length, name).toBe(n);
  });

  it("every row names its source, a confidence and the reason for it", () => {
    for (const it of shop.items) {
      expect(["high", "medium", "low"]).toContain(it.confidence);
      expect(it.reason.length).toBeGreaterThan(0);
    }
    for (const it of shop.items.filter((i) => ["attribute", "text", "dimension", "geometry"].includes(i.group) && i.value.kind !== "layer_total")) {
      expect(it.source.layer, `${it.group} ${it.key}`).toBeTruthy();
      expect(it.source.handle ?? it.source.block, `${it.group} ${it.key}`).toBeTruthy();
    }
  });
});

describe("layers, sheets, title block, blocks", () => {
  it("reads the layer table with state and use", () => {
    const layers = Object.fromEntries(rows(shop, "layer").map((l) => [l.key, l.value]));
    expect(Object.keys(layers)).toEqual(["0", "PC-TAG", "PC-OUTLINE", "PC-DIM", "TITLE", "SCHEDULE", "PC-HIDDEN", "PC-LOCKED"]);
    expect(layers["PC-HIDDEN"]).toMatchObject({ off: true, frozen: true });
    expect(layers["PC-LOCKED"]).toMatchObject({ locked: true, off: false });
    expect(layers["PC-TAG"]).toMatchObject({ colour: 3, entities: 13 });
  });

  it("reads the layouts with paper size and the viewport scale", () => {
    const sheets = rows(shop, "sheet");
    const byKey = Object.fromEntries(sheets.map((s) => [s.key, s]));
    expect(byKey["Model"].value).toMatchObject({ is_model: true });
    expect(byKey["A1-SHEET"].value).toMatchObject({ paper_mm: [841, 594], viewports: 1, tab_order: 1 });
    expect(byKey["A3-DETAIL"].value).toMatchObject({ paper_mm: [420, 297], tab_order: 2 });
    expect(byKey["A1-SHEET: viewport 2"].value).toMatchObject({ scale_denominator: 50 });
    expect(byKey["A1-SHEET: viewport 2"].text).toContain("1:50");
  });

  it("puts paper space entities on their layout, including a layout's own block", () => {
    const detail = rows(shop, "text").find((t) => t.text === "DETAIL 1 SECTION A-A");
    expect(detail?.source.layout).toBe("A3-DETAIL");
    expect(rows(shop, "title").every((t) => t.source.layout === "A1-SHEET")).toBe(true);
  });

  it("recognises the title block from its attributes", () => {
    const t = Object.fromEntries(rows(shop, "title").map((r) => [r.key, r.text]));
    expect(t).toEqual({
      "Drawing number": "ZT-SHOP-0001", Revision: "B", Date: "2026-11-30", Project: "ZTEST Precast Plant", Scale: "1:50", Title: "Ground floor slab layout", Sheet: "1 of 1", "Drawn by": "ZT",
    });
    expect(rows(shop, "title").every((r) => r.confidence === "high")).toBe(true);
  });

  it("counts blocks, with arrays, attributed inserts and the xref", () => {
    const b = Object.fromEntries(rows(shop, "block").map((r) => [r.key, r.value]));
    expect(b.ZSYMBOL).toMatchObject({ count: 9, attributed: 0, defined: true });
    expect(b.ELEM_TAG).toMatchObject({ count: 4, attributed: 4 });
    expect(b.ZXREF).toMatchObject({ count: 1, xref: true });
    expect(shop.coverage.inBlockDefinitions).toMatchObject({ blocks: 3, textRead: 2 });
  });
});

describe("attributes, text, dimensions, tables", () => {
  const marks = rows(shop, "attribute").filter((a) => a.key === "MARK" && a.source.block === "ELEM_TAG");

  it("reads the element tag attributes with their insert as parent", () => {
    expect(marks.map((m) => m.text)).toEqual(["ZT-IPL-9101", "ZT-IPL-9102", "ZT-HCS-9201", "ZT-COL-9301"]);
    const first = rows(shop, "attribute").filter((a) => a.source.parent === "A101").map((a) => [a.key, a.text]);
    expect(first).toEqual([["MARK", "ZT-IPL-9101"], ["TYPE", "IPL"], ["PIECES", "4"], ["VOLUME", "2.18"], ["WEIGHT", "5.45"]]);
    expect(marks[0].source).toMatchObject({ layer: "PC-TAG", layout: "Model", block: "ELEM_TAG" });
  });

  it("flags a hidden attribute", () => {
    const hidden = rows(shop, "attribute").find((a) => a.key === "INTERNAL_NOTE");
    expect(hidden?.value.invisible).toBe(true);
    expect(hidden?.reason).toMatch(/hidden/);
  });

  it("strips MTEXT formatting and keeps the raw text", () => {
    const note = rows(shop, "text").find((t) => t.source.handle === "C302")!;
    expect(note.value.plain).toBe("GENERAL NOTES:\n1. All dimensions in mm.\n2. Concrete C40/50\n3. Cover 25 mm min.");
    expect(String(note.value.raw)).toContain("\\fArial");
    expect(note.text).toBe("GENERAL NOTES: / 1. All dimensions in mm. / 2. Concrete C40/50 / 3. Cover 25 mm min.");
  });

  it("joins an MTEXT stored in chunks", () => {
    const long = rows(shop, "text").find((t) => String(t.value.plain).startsWith("LONG NOTE"))!;
    expect(String(long.value.plain)).toBe("LONG NOTE " + "x".repeat(300) + " END");
  });

  it("reads %% codes in plain TEXT and counts an empty text without a row", () => {
    expect(rows(shop, "text").some((t) => t.text === "Ø20 @ 150 T&B")).toBe(true);
    expect(shop.coverage.byType.TEXT.counted).toBe(1);
  });

  it("reads dimensions: measured, override, <> override, radius, angle, computed", () => {
    const d = rows(shop, "dimension");
    expect(d.map((x) => x.text)).toEqual(["6000", "6000 TYP.", "3000 MIN", "100", "1.571", "5000"]);
    expect(d[0].value).toMatchObject({ kind: "linear", measured: 6000, override: null, metres: 6 });
    expect(d[1].value).toMatchObject({ measured: 6000, override: "6000 TYP." });
    expect(d[2].value).toMatchObject({ kind: "aligned", measured: 3000, metres: 3 });
    expect(d[3].value).toMatchObject({ kind: "radius", measured: 100 });
    expect(d[4].value).toMatchObject({ kind: "angular", metres: null });
    expect(d[5]).toMatchObject({ confidence: "medium" });
    expect(d[5].value).toMatchObject({ measured: 5000, metres: 5 });
    expect(d[5].reason).toMatch(/Computed/);
  });

  it("reads the ACAD_TABLE cell text", () => {
    const t = rows(shop, "table")[0];
    expect(t.value).toMatchObject({ rows: 3, cols: 3 });
    expect(t.value.cells).toEqual([["Mark", "Pieces", "Weight t"], ["ZT-IPL-9101", "4", "5.45"], ["ZT-IPL-9102", "2", "4.10"]]);
    expect(t.confidence).toBe("medium");
  });
});

describe("geometry quantities", () => {
  const closed = rows(shop, "geometry").filter((g) => g.value.kind === "closed_polyline");
  const areas = Object.fromEntries(closed.map((g) => [g.source.handle, g]));

  it("computes area and perimeter of closed polylines in metres", () => {
    expect(areas["B201"].value).toMatchObject({ area_m2: 7.2, perimeter_m: 14.4, vertices: 4 });
    expect(areas["B207"].value).toMatchObject({ area_m2: 1, perimeter_m: 5 });
  });

  it("is exact for arc segments: two semicircles are a circle of diameter 1 m", () => {
    expect(areas["B204"].value.area_m2).toBeCloseTo(Math.PI / 4, 5);
    expect(areas["B204"].value.perimeter_m).toBeCloseTo(Math.PI, 5);
  });

  it("treats a polyline whose end points coincide as closed, with medium confidence", () => {
    expect(areas["B206"]).toMatchObject({ confidence: "medium" });
    expect(areas["B206"].value.area_m2).toBe(1);
  });

  it("lowers confidence when a polyline declares more vertices than it has", () => {
    const low = closed.find((g) => g.confidence === "low")!;
    expect(low.reason).toMatch(/declares 4 vertices but 3/);
  });

  it("totals per layer and layout: lines, open polylines, closed polylines, circles, arcs", () => {
    const t = rows(shop, "geometry").find((g) => g.key === "PC-OUTLINE" && g.value.kind === "layer_total")!;
    expect(t.value).toMatchObject({ lines: 3, line_length_m: 6, open_polylines: 1, circles: 1, arcs: 1 });
    expect(t.value.closed_polylines).toBe(7);
    expect(t.value.closed_area_m2).toBeCloseTo(7.2 + 7.2 + 0.9 + Math.PI / 4 + 1 + 0.125 + 1, 3);
    expect(t.value.open_length_m).toBeCloseTo(3.118, 3);
    expect(t.value.arc_length_m).toBeCloseTo(1.5708, 3);
    expect(t.value.circle_area_m2).toBeCloseTo(Math.PI * 0.01, 4);
    const sheet = rows(shop, "geometry").find((g) => g.key === "TITLE")!;
    expect(sheet.source.layout).toBe("A1-SHEET");
  });
});

describe("what is not read", () => {
  const nr = rows(shop, "not_read");

  it("lists solids, proxies, unsupported types and the xref with their reasons", () => {
    const byType = Object.fromEntries(nr.map((r) => [String(r.value.type), r.value]));
    expect(byType["3DSOLID"]).toMatchObject({ count: 2 });
    expect(String(byType["3DSOLID"].reason)).toMatch(/ACIS/);
    expect(String(byType["ACAD_PROXY_ENTITY"].reason)).toMatch(/Proxy/);
    expect(String(byType["AEC_WALL"].reason)).toMatch(/Proxy/);
    expect(String(byType["FOOBAR"].reason)).toMatch(/not supported/);
    expect(String(byType["INSERT"].reason)).toMatch(/not supplied/);
    expect((byType["3DSOLID"].handles as string[])[0]).toBe("F601");
    expect(shop.coverage.notRead).toBe(6);
  });

  it("counts hatches, splines, points and ellipses as counted only", () => {
    expect(shop.coverage.counted).toBe(7);
    expect(shop.coverage.byType.HATCH.counted).toBe(2);
  });

  it("reads the xref name and path and says it was not supplied", () => {
    const x = rows(shop, "xref")[0];
    expect(x.key).toBe("ZXREF");
    expect(x.text).toBe("..\\xrefs\\ZTEST-STRUCT.dwg");
    expect(x.value).toMatchObject({ inserted: 1, supplied: false });
  });

  it("hints at an exploded schedule and says the grid is not rebuilt yet", () => {
    const hint = nr.find((r) => r.key.startsWith("Exploded table"))!;
    expect(hint.text).toMatch(/exploded/);
    expect(hint.text).toMatch(/not rebuilt/);
  });
});

describe("line endings, units and encoding", () => {
  it("CRLF and LF files give the same result", () => {
    const crlf = ok(readDxf(fx("shop-drawing-crlf.dxf")));
    expect(crlf.items).toEqual(shop.items);
    expect(crlf.coverage).toEqual(shop.coverage);
  });

  it("assumes millimetres when the file states no unit, and says so at low confidence", () => {
    const r = ok(readDxf(fx("no-units.dxf")));
    expect(r.header.units).toMatchObject({ assumed: true, metresPerUnit: 0.001 });
    expect(r.warnings.join(" ")).toMatch(/does not state its drawing units/);
    const g = rows(r, "geometry").find((x) => x.value.kind === "closed_polyline")!;
    expect(g.value.area_m2).toBe(0.5);
    expect(g.confidence).toBe("low");
  });

  it("uses the stated unit: a file in metres is not scaled", () => {
    const r = ok(readDxf(fx("metres.dxf")));
    expect(r.header.units).toMatchObject({ name: "metres", assumed: false });
    expect(rows(r, "geometry").find((x) => x.value.kind === "closed_polyline")!.value.area_m2).toBe(7.2);
  });

  it("resolves units: imperial files without $INSUNITS read as inches", () => {
    expect(resolveUnits(null, 0)).toMatchObject({ assumed: true, metresPerUnit: 0.0254 });
    expect(resolveUnits(1, 1)).toMatchObject({ assumed: false, name: "inches" });
    expect(resolveUnits(0, 1)).toMatchObject({ assumed: true, metresPerUnit: 0.001 });
  });

  it("decodes a Windows-1252 file with accented text", () => {
    const text = readFileSync(path.resolve(__dirname, "../__fixtures__/metres.dxf"), "latin1").replace('"A-SLAB"', "A-SLAB");
    const withText = text.replace("0\nENDSEC\n0\nEOF", "0\nTEXT\n5\nAA\n8\n0\n10\n0\n20\n0\n40\n1\n1\nCafé plat\n0\nENDSEC\n0\nEOF");
    const r = ok(readDxf(new Uint8Array(Buffer.from(withText, "latin1"))));
    expect(rows(r, "text")[0].text).toBe("Café plat");
  });
});

describe("failure paths", () => {
  it("a truncated file is read as far as it goes and marked partial", () => {
    const r = ok(readDxf(fx("truncated.dxf")));
    expect(r.partial).toBe(true);
    expect(r.warnings.join(" ")).toMatch(/ends early/);
    expect(rows(r, "title")).toHaveLength(0); // the title block comes after the cut
    expect(rows(r, "attribute").some((a) => a.text === "ZT-HCS-9201")).toBe(true);
    expect(rows(r, "attribute").some((a) => a.text === "ZT-COL-9301")).toBe(false);
  });

  it("a file with a bad group code stops there and keeps what came before", () => {
    const r = ok(readDxf(fx("bad-code.dxf")));
    expect(r.partial).toBe(true);
    expect(r.warnings.join(" ")).toMatch(/stopped at line \d+: it is not a DXF group code/i);
    expect(r.coverage.byType.LINE.read).toBe(1);
  });

  it("text that is not a DXF is unreadable", () => {
    const r = readDxf(fx("not-a-dxf.dxf"));
    expect(r).toMatchObject({ ok: false, status: "unreadable" });
  });

  it("binary DXF, DWG and Revit files are recognised, never parsed", () => {
    expect(readDxf(fx("binary.dxf"))).toMatchObject({ ok: false, status: "unsupported", message: expect.stringMatching(/binary DXF/) });
    expect(readDxf(fx("drawing.dwg"))).toMatchObject({ ok: false, status: "unsupported", message: "Export DXF (AutoCAD) or IFC (Revit) to read this file." });
    expect(readDxf(fx("model.rvt"))).toMatchObject({ ok: false, status: "unsupported", message: "Export DXF (AutoCAD) or IFC (Revit) to read this file." });
  });

  it("an empty file is unreadable", () => {
    expect(readDxf(new Uint8Array())).toMatchObject({ ok: false });
    expect(readDxf("")).toMatchObject({ ok: false, status: "unreadable" });
  });
});

describe("sniffing", () => {
  it("recognises each kind from the first bytes", () => {
    expect(sniffCad(fx("shop-drawing.dxf").subarray(0, 4096)).kind).toBe("dxf");
    expect(sniffCad(fx("binary.dxf")).kind).toBe("dxf_binary");
    expect(sniffCad(fx("drawing.dwg"))).toMatchObject({ kind: "dwg", version: "AC1027" });
    expect(sniffCad(fx("model.rvt")).kind).toBe("rvt");
    expect(sniffCad(new TextEncoder().encode("ISO-10303-21;\nHEADER;")).kind).toBe("ifc");
    expect(sniffCad(new TextEncoder().encode("hello")).kind).toBe("other");
  });
  it("names the kind a file name suggests", () => {
    expect(cadKindOfName("A.DXF")).toBe("dxf");
    expect(cadKindOfName("a.dwg")).toBe("dwg");
    expect(cadKindOfName("a.rvt")).toBe("rvt");
    expect(cadKindOfName("a.pdf")).toBeNull();
    expect(cadKindOfName(null)).toBeNull();
  });
});

describe("the small parts", () => {
  it("MTEXT: line breaks, fonts, stacks, grouping, escapes, non-breaking space", () => {
    expect(mtextToPlain("{\\fArial|b1;Bold}\\Pnext")).toBe("Bold\nnext");
    expect(mtextToPlain("\\H2.5x;big \\C1;red\\L underline\\l")).toBe("big red underline");
    expect(mtextToPlain("C\\S40/50;")).toBe("C40/50");
    expect(mtextToPlain("1\\S1^2;")).toBe("11/2");
    expect(mtextToPlain("a\\\\b \\{x\\}")).toBe("a\\b {x}");
    expect(mtextToPlain("25\\~mm")).toBe("25 mm");
    expect(mtextToPlain("\\U+00D8 20")).toBe("Ø 20");
  });
  it("TEXT: %% codes", () => {
    expect(textToPlain("%%c20 %%d %%p5 100%%%")).toBe("Ø20 ° ±5 100%");
    expect(textToPlain("%%uunderlined%%u")).toBe("underlined");
  });
  it("polylines: a rectangle, an open run, a circle from two bulges", () => {
    expect(polyMetrics([{ x: 0, y: 0, bulge: 0 }, { x: 4, y: 0, bulge: 0 }, { x: 4, y: 3, bulge: 0 }, { x: 0, y: 3, bulge: 0 }], true)).toMatchObject({ length: 14, area: 12, bbox: [0, 0, 4, 3] });
    expect(polyMetrics([{ x: 0, y: 0, bulge: 0 }, { x: 3, y: 4, bulge: 0 }], false)).toMatchObject({ length: 5, area: 0 });
    const circle = polyMetrics([{ x: 0, y: 0, bulge: 1 }, { x: 2, y: 0, bulge: 1 }], true);
    expect(circle.area).toBeCloseTo(Math.PI, 6);
    expect(circle.length).toBeCloseTo(2 * Math.PI, 6);
    // A clockwise rectangle has the same positive area.
    expect(polyMetrics([{ x: 0, y: 0, bulge: 0 }, { x: 0, y: 3, bulge: 0 }, { x: 4, y: 3, bulge: 0 }, { x: 4, y: 0, bulge: 0 }], true).area).toBe(12);
  });
  it("title fields are matched by attribute name, ignoring case and separators", () => {
    expect(titleFieldOf("DWG_NO")).toBe("drawing_no");
    expect(titleFieldOf("Drawing Number")).toBe("drawing_no");
    expect(titleFieldOf("rev")).toBe("revision");
    expect(titleFieldOf("MARK")).toBeNull();
    expect(titleFieldOf("Drawn-By")).toBe("drawn_by");
  });
  it("the tokenizer reads pairs, stops at EOF and reports a bad line", () => {
    const t = tokenize("0\nSECTION\n2\nHEADER\n0\nENDSEC\n0\nEOF\n0\nSECTION\n");
    expect(t.n).toBe(4);
    expect(t.sawEof).toBe(true);
    expect(tokenize("0\nSECTION\nX\nY\n").badLine).toBe(3);
    expect(tokenize("0\nSECTION\n2").truncatedPair).toBe(true);
  });
});

// ── Volume and speed ────────────────────────────────────────────────────────────────────────────────────────────────

function bigDxf(texts: number, lines: number): string {
  const out: string[] = ["0", "SECTION", "2", "HEADER", "9", "$INSUNITS", "70", "4", "0", "ENDSEC", "0", "SECTION", "2", "ENTITIES"];
  for (let i = 0; i < texts; i++) out.push("0", "TEXT", "5", (i + 0x1000).toString(16), "8", "NOTES", "10", String(i), "20", "0", "40", "10", "1", `Note ${i}`);
  for (let i = 0; i < lines; i++) out.push("0", "LINE", "5", (i + 0x90000).toString(16), "8", "GRID", "10", String(i), "20", "0", "11", String(i), "21", "1000");
  out.push("0", "ENDSEC", "0", "EOF");
  return out.join("\n") + "\n";
}

describe("large files", () => {
  it("reads about 4 MB of entities in well under the request budget", () => {
    const text = bigDxf(40_000, 60_000);
    expect(text.length).toBeGreaterThan(3_500_000);
    const t0 = Date.now();
    const r = ok(readDxf(text));
    const ms = Date.now() - t0;
    expect(ms).toBeLessThan(5_000);
    expect(r.coverage.byType.LINE.read).toBe(60_000);
    expect(r.items.find((i) => i.group === "geometry")?.value.line_length_m).toBeCloseTo(60_000, 3);
  });

  it("a list that reaches its row limit says so: the rest is counted as not read, never dropped silently", () => {
    const r = ok(readDxf(bigDxf(ROW_LIMITS.text + 500, 0)));
    expect(rows(r, "text")).toHaveLength(ROW_LIMITS.text);
    expect(r.coverage.truncated.text).toBe(500);
    expect(r.coverage.byType.TEXT).toMatchObject({ found: ROW_LIMITS.text + 500, read: ROW_LIMITS.text, notRead: 500 });
    expect(r.coverage.notReadReasons["Row limit for this list reached"]).toBe(500);
    expect(r.warnings.join(" ")).toMatch(/500 rows of text/);
    expect(r.coverage.read + r.coverage.counted + r.coverage.notRead).toBe(r.coverage.total);
  });
});
