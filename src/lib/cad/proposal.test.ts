import { describe, expect, it } from "vitest";
import { PCBS_CAD_MAPPING } from "@/extensions/pcbs/cadMapping";
import { EMPTY_CAD_MAPPING } from "./config";
import { buildProposal, overallStatus, runChecks, summaryOf, type ProductProposal, type SourceRef } from "./proposal";
import { readSheet } from "./sheetParse";
import { sheetItems } from "./sheetItems";
import { sheetFixture } from "./testing/sheetFixture";

const main = readSheet(sheetFixture("V2C-IPL-1001-C-EXTERNAL WALL"));
const rebar = readSheet(sheetFixture("V2C-IPL-1001R"));
const ref = (no: string, rev: string): SourceRef => ({ drawing_id: `d-${no}`, drawing_no: no, revision_id: `r-${no}`, rev_label: rev });

const build = (cfg = PCBS_CAD_MAPPING, withRebar = true, edits: ProductProposal["edits"] = []) =>
  buildProposal({ cfg, base: "V2C-IPL-1001", typeCode: "IPL", main: { ref: ref("V2C-IPL-1001", "C"), read: main }, sheets: [], rebar: withRebar ? { ref: ref("V2C-IPL-1001R", "B"), read: rebar } : null, edits })!;

const check = (p: ProductProposal, id: string) => p.checks.find((c) => c.id === id)!;

describe("the proposed product V2C-IPL-1001", () => {
  const p = build();
  it("is one product with the sheet's own values, whatever REQUIRED QTY is", () => {
    expect(p.base).toBe("V2C-IPL-1001");
    expect(p.type).toBe("IPL");
    expect(summaryOf(p)).toMatchObject({ required_qty: 1, volume_m3: 3.92, weight_t: 9.8, area_m2: 22.66 });
  });
  it("concrete says a mix code is needed and invents none", () => {
    const c = p.lines.find((l) => l.kind === "concrete")!;
    expect(c).toMatchObject({ status: "mix_needed", sku: null, qty: 3.92 });
    expect(check(p, "mix").status).toBe("warn");
  });
  it("rebar is summed per diameter from the schedule and mapped from the table", () => {
    const bars = p.lines.filter((l) => l.kind === "rebar");
    expect(bars.map((b) => b.label).join(" ")).toMatch(/12/);
    expect(bars.every((b) => b.status === "mapped" && b.sku)).toBe(true);
    const kg = bars.reduce((t, b) => t + (b.qty ?? 0), 0);
    expect(Math.round(kg * 100) / 100).toBe(137.11);
    expect(bars.find((b) => b.sku === PCBS_CAD_MAPPING.rebarByDia["12"].sku)!.bom_uom).toBe("t");
  });
  it("mesh is flagged for a quantity, never guessed", () => {
    const mesh = p.lines.filter((l) => l.kind === "mesh");
    expect(mesh.length).toBeGreaterThan(0);
    expect(mesh.every((m) => m.status === "qty_needed" && m.bom_qty === null)).toBe(true);
  });
  it("accessories come from the catalogue; an unmapped one says code needed", () => {
    const acc = p.lines.filter((l) => l.kind === "accessory");
    expect(acc.length).toBeGreaterThan(0);
    expect(acc.some((a) => a.status === "mapped" && a.sku)).toBe(true);
    expect(acc.some((a) => a.status === "code_needed" && a.sku === null)).toBe(true);
  });
  it("the checks pass where the sheet agrees with itself", () => {
    expect(check(p, "weight").status).toBe("pass");
    expect(check(p, "rebar_drawing").status).toBe("pass");
    expect(check(p, "rebar_sum").status).toBe("pass");
    expect(check(p, "catalogue_qty").status).toBe("pass");
    expect(check(p, "required_qty").status).toBe("pass");
    expect(overallStatus(p.checks)).toBe("warn");
  });
});

describe("with no workspace tables every line says what it needs", () => {
  const p = build({ ...EMPTY_CAD_MAPPING, numbers: PCBS_CAD_MAPPING.numbers });
  it("maps nothing and sends nothing", () => {
    expect(p.lines.every((l) => l.sku === null)).toBe(true);
    expect(p.lines.filter((l) => l.kind === "rebar").every((l) => l.status === "code_needed")).toBe(true);
    expect(check(p, "mapped").status).toBe("warn");
  });
});

describe("a product without its rebar drawing", () => {
  const p = build(PCBS_CAD_MAPPING, false);
  it("has no rebar lines and says so", () => {
    expect(p.lines.filter((l) => l.kind === "rebar")).toHaveLength(0);
    expect(check(p, "rebar_drawing").status).toBe("warn");
    expect(check(p, "rebar_sum").status).toBe("open");
  });
});

describe("the checks", () => {
  const p = build();
  const run = (spec: ProductProposal["spec"], rebarRows = rebar.pages.find((x) => x.rebar)!.rebar!) =>
    runChecks({ ...p, spec }, PCBS_CAD_MAPPING, { hasRebarDrawing: true, rebar: rebarRows, registerRev: "C", catalogue: [] });
  const cite = (value: number) => ({ value, evidence: { page: 1, quote: "q", origin: "text" as const } });

  it("3.92 m3 gives 9.80 t", () => expect(run({ volume_m3: cite(3.92), weight_t: cite(9.8) }).find((c) => c.id === "weight")!.status).toBe("pass"));
  it("a weight more than 2% off fails", () => {
    const c = run({ volume_m3: cite(3.92), weight_t: cite(11) }).find((x) => x.id === "weight")!;
    expect(c.status).toBe("fail");
    expect(c.detail).toMatch(/9\.8/);
  });
  it("a missing value leaves the check open", () => expect(run({ volume_m3: cite(3.92) }).find((c) => c.id === "weight")!.status).toBe("open"));
  it("a schedule that adds up to the stated total passes, a broken total fails", () => {
    const r = rebar.pages.find((x) => x.rebar)!.rebar!;
    expect(run({}, r).find((c) => c.id === "rebar_sum")!.status).toBe("pass");
    expect(run({}, { ...r, total: { ...r.total!, value: 150 } }).find((c) => c.id === "rebar_sum")!.status).toBe("fail");
  });
  it("a catalogue quantity of zero fails", () => {
    const cat = main.pages[0].catalogue.map((c, i) => (i === 0 ? { ...c, qty: 0 } : c));
    const out = runChecks(p, PCBS_CAD_MAPPING, { hasRebarDrawing: true, rebar: null, registerRev: "C", catalogue: cat });
    expect(out.find((c) => c.id === "catalogue_qty")!.status).toBe("fail");
  });
  it("a printed number or revision that differs from the register is flagged", () => {
    const out = runChecks(p, PCBS_CAD_MAPPING, { hasRebarDrawing: false, rebar: null, registerRev: "D", catalogue: [] });
    expect(out.find((c) => c.id === "revision")!.status).toBe("warn");
  });
});

describe("what a person changes survives a re-read", () => {
  const at = "2026-12-07T10:00:00Z";
  it("a typed item code maps the line, and a quantity changes the amount", () => {
    const base = build();
    const mesh = base.lines.find((l) => l.kind === "mesh")!;
    const conc = base.lines.find((l) => l.kind === "concrete")!;
    const p = build(PCBS_CAD_MAPPING, true, [
      { path: `line.${mesh.id}.qty`, value: 12, by: "u1", at },
      { path: `line.${mesh.id}.sku`, value: "0104000017", by: "u1", at },
      { path: `line.${conc.id}.sku`, value: "CON-40", by: "u1", at },
      { path: "spec.weight_t", value: 9.9, by: "u1", at },
    ]);
    expect(p.lines.find((l) => l.id === mesh.id)).toMatchObject({ qty: 12, sku: "0104000017", status: "mapped", edited: true });
    expect(p.lines.find((l) => l.id === conc.id)).toMatchObject({ sku: "CON-40", status: "mapped" });
    expect(p.spec.weight_t).toMatchObject({ value: 9.9, evidence: { origin: "user" } });
  });
  it("clearing a code goes back to needing one", () => {
    const l = build().lines.find((x) => x.kind === "rebar")!;
    const p = build(PCBS_CAD_MAPPING, true, [{ path: `line.${l.id}.sku`, value: null, by: "u1", at }]);
    expect(p.lines.find((x) => x.id === l.id)).toMatchObject({ sku: null, status: "code_needed" });
  });
});

describe("Everything read", () => {
  it("lists each value with its page and quote, and what was not found", () => {
    const items = sheetItems(main);
    expect(items.length).toBeGreaterThan(20);
    expect(items.every((i) => i.key.length > 0)).toBe(true);
    const vol = items.find((i) => i.key === "spec.volume_m3")!;
    expect(vol.source).toMatchObject({ page: 1, origin: "text" });
    expect(vol.confidence).toBe("high");
    expect(items.some((i) => i.group === "not_read")).toBe(true);
  });
});

describe("cast-in items of a Jarir sheet (CJ-IPN-2024)", () => {
  const ev = (quote: string) => ({ ...main.pages[0].catalogue[0].evidence, quote });
  const line = (no: string, text: string, qty: number) => ({ no, text, qty, unit: "pcs", evidence: ev(`${no} ${text} ${qty} PCS.`) });
  const read = { ...main, pages: main.pages.map((pg, i) => i === 0 ? { ...pg, catalogue: [
    line("1", "HA-5.0T 2 HOLE ANCHOR", 4), line("2", "Ø16mm DOWEL BAR, L=880mm", 2), line("3", "RD20 DEMOULDING SOCKET", 4), line("4", "RD16 FIXING SOCKET", 2),
  ] } : pg) };
  const p = buildProposal({ cfg: PCBS_CAD_MAPPING, base: "V2C-IPL-1001", typeCode: "IPL", main: { ref: ref("V2C-IPL-1001", "C"), read }, sheets: [], rebar: null })!;
  it("a dowel bar is weighed from its diameter and length, not counted in pieces", () => {
    const bar = p.lines.find((l) => l.id === "acc-2")!;
    expect(bar).toMatchObject({ kind: "rebar", qty: 2.78, unit: "kg", sku: PCBS_CAD_MAPPING.rebarByDia["16"].sku, bom_qty: 0.0028, bom_uom: "t", status: "mapped" });
    expect(bar.source).toBe("2 pcs × 0.88 m × 1.578 kg/m (Ø16) = 2.78 kg");
  });
  it("anchors and sockets get PCBS's item codes, with the drawing's piece counts", () => {
    const got = Object.fromEntries(p.lines.filter((l) => l.kind === "accessory").map((l) => [l.id, `${l.sku} ${l.bom_qty} ${l.bom_uom}`]));
    expect(got).toEqual({ "acc-1": "0105000027 4 Pcs", "acc-3": "0105000004 4 Pcs", "acc-4": "0105000002 2 Pcs" });
  });
  it("cut pipe goes to the BOM as its share of a 4 m length (CJ-IPN-3024, as on PCBS-048264)", () => {
    const r2 = { ...main, pages: main.pages.map((pg, i) => i === 0 ? { ...pg, catalogue: [line("1", "HA-2.5T 2 HOLE ANCHOR", 2), line("2", "Ø70mm CORRUGATED PIPE, L=550mm", 2)] } : pg) };
    const q = buildProposal({ cfg: PCBS_CAD_MAPPING, base: "V2C-IPL-1001", typeCode: "IPL", main: { ref: ref("V2C-IPL-1001", "C"), read: r2 }, sheets: [], rebar: null })!;
    const pipe = q.lines.find((l) => l.id === "acc-2")!;
    expect(pipe).toMatchObject({ qty: 1.1, unit: "m", sku: "0105000023", bom_qty: 0.275, bom_uom: "Pcs", status: "mapped" });
    expect(pipe.source).toBe("2 pcs × 0.55 m = 1.1 m; one item is 4 m, so 0.275 Pcs");
    expect(q.lines.find((l) => l.id === "acc-1")).toMatchObject({ sku: "0105000026", bom_qty: 2, bom_uom: "Pcs" });
  });
});
