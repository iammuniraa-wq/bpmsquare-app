import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { readDxf } from "./reader";
import { arcPoints, flattenBulges, matrixKind } from "./drawing";
import { ARC, CIRCLE, LINE, POLY, type DrawingLayout, type DrawingModel, type GeoPrim } from "../drawingModel";
import { MAX_DRAW_PRIMS } from "../limits";
import { READER_VERSION } from "../types";

// The drawable geometry of the synthetic ZTEST fixtures: blocks expanded with position, scale, rotation, mirroring and array spacing, nested and
// self-calling inserts, bulges, dimension blocks, layouts, layers, and the primitive limit. Expected numbers are noted in scripts/gen-cad-fixtures.mjs.

const fx = (name: string) => new Uint8Array(readFileSync(path.resolve(__dirname, "../__fixtures__", name)));
function modelOf(name: string, opts?: { drawingLimit?: number }): DrawingModel {
  const o = readDxf(fx(name), opts);
  if (!o.ok) throw new Error(o.message);
  return o.drawing;
}
const geo = readDxf(fx("geometry.dxf"));
if (!geo.ok) throw new Error(geo.message);
const m = geo.drawing;
const model = m.layouts.find((l) => l.name === "Model")!;
const sheet = m.layouts.find((l) => l.name === "SHEET")!;
const idx = (h: string) => m.handles.indexOf(h);
const geoOf = (l: DrawingLayout, h: string): GeoPrim[] => l.geo.filter((p) => p[2] === idx(h));
const textOf = (l: DrawingLayout, h: string) => l.text.filter((t) => t[1] === idx(h));
const kinds = (ps: GeoPrim[], k: number) => ps.filter((p) => p[0] === k);
const mod360 = (a: number) => ((a % 360) + 360) % 360;
const layerName = (p: GeoPrim) => m.layers[p[1]].name;
const near = (a: number, b: number, eps = 1e-3) => expect(Math.abs(a - b)).toBeLessThan(eps);

describe("layers and layouts", () => {
  it("lists the layer table with colour, off and frozen, and a true colour", () => {
    const by = Object.fromEntries(m.layers.map((l) => [l.name, l]));
    expect(by.WALL).toMatchObject({ aci: 1, off: false, frozen: false });
    expect(by.HIDDEN).toMatchObject({ aci: 3, off: true });
    expect(by.FRZ).toMatchObject({ aci: 5, frozen: true });
    expect(by.TRUE).toMatchObject({ rgb: "#2040ff" });
    expect(by.WALL.count).toBeGreaterThan(40);
  });

  it("Model comes first, then the layouts in tab order, and a layout object without entities is still listed", () => {
    expect(m.layouts.map((l) => [l.name, l.kind])).toEqual([["Model", "model"], ["SHEET", "paper"]]);
    expect(sheet.paper).toEqual([420, 297]);
    const shop = modelOf("shop-drawing.dxf");
    expect(shop.layouts.map((l) => l.name)).toEqual(["Model", "A1-SHEET", "A3-DETAIL"]);
    expect(shop.layouts[2].text.map((t) => t[6])).toEqual(["DETAIL 1 SECTION A-A"]);
  });

  it("extents cover the shapes, including the bulge of a polyline", () => {
    const e = model.extents!;
    expect(e[1]).toBeLessThanOrEqual(-50);
    expect(e[2]).toBeGreaterThanOrEqual(10100);
    expect(e[3]).toBeGreaterThanOrEqual(9000);
    expect(sheet.extents).toEqual([0, 0, 420, 248]);
  });

  it("records the reader version, the units and that nothing was simplified", () => {
    expect(m).toMatchObject({ v: 1, readerVersion: READER_VERSION, units: "millimetres", simplified: false, limit: MAX_DRAW_PRIMS });
    expect(m.primitives).toBe(m.layouts.reduce((n, l) => n + l.geo.length + l.text.length, 0));
  });
});

describe("blocks are expanded with their transform, and the INSERT is the pickable owner", () => {
  it("scale 2 and rotation 90 at (1000, 2000): the line, the circle, the arc and the text move together", () => {
    const g = geoOf(model, "I1");
    expect(g).toHaveLength(4);
    expect(kinds(g, LINE)[0].slice(3)).toEqual([1000, 2000, 1000, 2200]);
    const c = kinds(g, CIRCLE)[0];
    expect(c.slice(3)).toEqual([900, 2100, 20]);
    const a = kinds(g, ARC)[0];
    expect(a.slice(3, 6)).toEqual([1000, 2000, 100]);
    expect([mod360(a[6]), mod360(a[7])]).toEqual([90, 180]);
    const t = textOf(model, "I1");
    expect(t).toHaveLength(1);
    expect(t[0].slice(2, 7)).toEqual([980, 2020, 10, 90, "U"]);
  });

  it("a shape on layer 0 takes the layer of the INSERT; a shape on its own layer keeps it", () => {
    const g = geoOf(model, "I1");
    expect(kinds(g, LINE).map(layerName)).toEqual(["WALL"]);
    expect(kinds(g, ARC).map(layerName)).toEqual(["WALL"]);
    const shop = readDxf(fx("shop-drawing.dxf"));
    if (!shop.ok) throw new Error();
    const l = shop.drawing.layers.map((x) => x.name);
    expect(l).toContain("PC-TAG");
  });

  it("the block's base point is subtracted", () => {
    expect(geoOf(model, "I4")[0].slice(3)).toEqual([1000, 1000, 1100, 1000]);
  });

  it("a nested insert is placed by both transforms and owned by the outermost INSERT", () => {
    const g = geoOf(model, "I2");
    expect(g).toHaveLength(5);
    expect(g.some((p) => p[0] === LINE && p.slice(3).join() === "200,3000,300,3000")).toBe(true);
    expect(g.some((p) => p[0] === LINE && p.slice(3).join() === "0,3000,0,3100")).toBe(true);
    expect(textOf(model, "I2")[0].slice(2, 4)).toEqual([210, 3010]);
  });

  it("an array places columns x rows copies at the spacing", () => {
    const g = geoOf(model, "I3");
    expect(g).toHaveLength(16);
    const starts = kinds(g, LINE).map((p) => `${p[3]},${p[4]}`).sort();
    expect(starts).toEqual(["0,5000", "0,5300", "300,5000", "300,5300"]);
    expect(textOf(model, "I3")).toHaveLength(4);
  });

  it("a mirrored insert mirrors its arcs and bulges", () => {
    const g = geoOf(model, "I5");
    const a = kinds(g, ARC)[0];
    expect(a.slice(3, 6)).toEqual([3000, 0, 50]);
    expect([mod360(a[6]), mod360(a[7])]).toEqual([90, 180]);
    const poly = kinds(g, POLY).find((p) => p[6] !== 0)!;
    expect(poly[6]).toBe(-1);
    expect(poly[4]).toBe(3000);
    expect(poly[7]).toBe(2900);
  });

  it("an unequal scale turns a circle into a polyline and flattens bulges, so the shape stays true", () => {
    const g = geoOf(model, "I6");
    expect(kinds(g, CIRCLE)).toHaveLength(0);
    const polys = kinds(g, POLY);
    expect(polys.length).toBeGreaterThanOrEqual(2);
    for (const p of polys) for (let i = 6; i < p.length; i += 3) expect(p[i]).toBe(0);
    const ring = polys.find((p) => p[3] === 1)!;
    expect((ring.length - 4) / 3).toBe(48);
    const xs = []; for (let i = 4; i < ring.length; i += 3) xs.push(ring[i]);
    near(Math.max(...xs) - Math.min(...xs), 40, 0.01);
  });

  it("a block that calls itself stops at the depth limit and an undefined block draws nothing", () => {
    expect(geoOf(model, "I7")).toHaveLength(8);
    expect(geoOf(model, "I8")).toHaveLength(0);
  });

  it("a hidden attribute is not drawn; a visible one is, in the INSERT's name", () => {
    const shop = readDxf(fx("shop-drawing.dxf"));
    if (!shop.ok) throw new Error();
    const d = shop.drawing;
    const texts = d.layouts.flatMap((l) => l.text.map((t) => t[6]));
    expect(texts).not.toContain("check cores");
    expect(texts).toContain("ZT-IPL-9101");
    expect(d.layouts[0].text.filter((t) => t[6] === "ZT-IPL-9101").map((t) => d.handles[t[1]]).sort()).toEqual(["A101", "C301"]);
    const tag = d.layouts[0].text.filter((t) => t[6] === "ELEMENT TAG");
    expect(tag).toHaveLength(4);
    expect(tag.some((t) => t[2] === 1000 && t[3] === 920)).toBe(true);
  });
});

describe("the other entities", () => {
  it("a dimension is drawn from its block, or from its points and text when the block is missing", () => {
    expect(geoOf(model, "D1")).toEqual([[LINE, expect.any(Number), idx("D1"), 0, 1000, 5000, 1000]]);
    expect(geoOf(model, "D2")[0].slice(3)).toEqual([0, 6500, 3000, 6500]);
    expect(textOf(model, "D2")[0].slice(2, 8)).toEqual([1500, 7000, 0, 0, "3000", 1]);
  });

  it("a polyline keeps its bulges at identity, hatch boundaries and solids come out as closed outlines, an ellipse as a ring", () => {
    expect(geoOf(model, "P1")[0]).toEqual([POLY, expect.any(Number), idx("P1"), 1, 10000, 0, 1, 10100, 0, 1]);
    const h = geoOf(model, "H1")[0];
    expect(h[0]).toBe(POLY); expect(h[3]).toBe(1); expect((h.length - 4) / 3).toBe(4);
    expect(geoOf(model, "S1")[0].slice(4).filter((_, i) => i % 3 !== 2)).toEqual([0, 0, 100, 0, 100, 50, 0, 50]);
    const e = geoOf(model, "E1")[0];
    expect(e[3]).toBe(1); expect((e.length - 4) / 3).toBeGreaterThanOrEqual(48);
  });

  it("text carries its anchor and position; MTEXT keeps its lines and moves to the first baseline", () => {
    expect(textOf(model, "T1")[0]).toEqual([expect.any(Number), idx("T1"), 500, 500, 40, 0, "TAG-1", 0]);
    expect(textOf(model, "M1")[0]).toEqual([expect.any(Number), idx("M1"), 500, 860, 40, 0, "LINE ONE\nLINE TWO", 1]);
  });

  it("a layer that is off or frozen still has its shapes, on the layer, so the viewer can hide them", () => {
    expect(geoOf(model, "P2").map(layerName)).toEqual(["HIDDEN"]);
    expect(geoOf(model, "P3").map(layerName)).toEqual(["FRZ"]);
  });

  it("a paper layout holds its own shapes and viewport outlines, but not the sheet-sized viewport", () => {
    expect(sheet.geo).toHaveLength(2);
    expect(geoOf(sheet, "L1")[0].slice(3)).toEqual([0, 0, 420, 0]);
    const v = geoOf(sheet, "V2")[0];
    expect(v[3]).toBe(1);
    expect(v.slice(4).filter((_, i) => i % 3 !== 2)).toEqual([60, 48, 360, 48, 360, 248, 60, 248]);
  });

  it("the file's other results are untouched by the geometry", () => {
    const shop = readDxf(fx("shop-drawing.dxf"));
    if (!shop.ok) throw new Error();
    expect(shop.coverage.total).toBe(96);
    expect(shop.items.length).toBeGreaterThan(90);
  });
});

describe("the primitive limit", () => {
  it("stops at the limit, says so, and counts what was left out", () => {
    const small = modelOf("geometry.dxf", { drawingLimit: 20 });
    expect(small.primitives).toBe(20);
    expect(small.simplified).toBe(true);
    expect(small.layouts.reduce((n, l) => n + l.geo.length + l.text.length, 0)).toBe(20);
    expect(small.layouts.reduce((n, l) => n + l.dropped, 0)).toBeGreaterThan(0);
    const o = readDxf(fx("geometry.dxf"), { drawingLimit: 20 });
    if (!o.ok) throw new Error();
    expect(o.warnings.some((w) => /simplified/i.test(w))).toBe(true);
  });

  it("paper layouts are drawn first, so a big model space cannot use up the budget before them", () => {
    const small = modelOf("geometry.dxf", { drawingLimit: 3 });
    expect(small.layouts.find((l) => l.name === "SHEET")!.geo).toHaveLength(2);
    expect(small.layouts.find((l) => l.name === "Model")!.geo.length + small.layouts.find((l) => l.name === "Model")!.text.length).toBe(1);
  });

  it("a drawing under the limit is not simplified, and the limit is 200 000", () => {
    expect(modelOf("geometry.dxf").simplified).toBe(false);
    expect(MAX_DRAW_PRIMS).toBe(200_000);
  });

  it("a hundred thousand shapes are read, kept and stored compactly", () => {
    const lines: string[] = ["0", "SECTION", "2", "ENTITIES"];
    for (let i = 0; i < 100_000; i++) lines.push("0", "LINE", "5", i.toString(16), "8", "L" + (i % 7), "10", String(i), "20", "0", "11", String(i + 1), "21", "5");
    lines.push("0", "ENDSEC", "0", "EOF");
    const t0 = performance.now();
    const o = readDxf(lines.join("\n") + "\n");
    if (!o.ok) throw new Error(o.message);
    expect(o.drawing.primitives).toBe(100_000);
    expect(o.drawing.simplified).toBe(false);
    expect(JSON.stringify(o.drawing).length).toBeLessThan(9_000_000);
    expect(performance.now() - t0).toBeLessThan(20_000);
  }, 30_000);
});

describe("transform maths", () => {
  it("recognises a matrix that keeps circles round, and a mirror", () => {
    expect(matrixKind([1, 0, 0, 1, 5, 5])).toMatchObject({ similar: true, mirrored: false, scale: 1, rotDeg: 0 });
    const k = matrixKind([0, 2, -2, 0, 0, 0]);
    expect(k).toMatchObject({ similar: true, mirrored: false, scale: 2 });
    near(k.rotDeg, 90);
    expect(matrixKind([2, 0, 0, 1, 0, 0]).similar).toBe(false);
    expect(matrixKind([-1, 0, 0, 1, 0, 0])).toMatchObject({ similar: true, mirrored: true });
  });

  it("flattens a semicircle bulge through its apex, and samples an arc from end to end", () => {
    const pts = flattenBulges([{ x: 0, y: 0, b: 1 }, { x: 100, y: 0, b: 0 }], false);
    expect(pts[0]).toEqual([0, 0]);
    expect(pts[pts.length - 1]).toEqual([100, 0]);
    const apex = pts.reduce((a, p) => (p[1] < a[1] ? p : a), pts[0]);
    near(apex[0], 50, 1); near(apex[1], -50, 0.5);
    const arc = arcPoints(0, 0, 10, 0, 90, 6);
    near(arc[0][0], 10); near(arc[arc.length - 1][1], 10);
    const wrap = arcPoints(0, 0, 10, 270, 90, 10);
    near(wrap[0][1], -10); near(wrap[wrap.length - 1][1], 10);
  });
});
