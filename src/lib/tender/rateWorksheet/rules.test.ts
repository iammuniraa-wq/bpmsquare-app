import { describe, expect, it } from "vitest";
import { tipTextProblems } from "@/lib/infoTip";
import { costPerUnit, outputCost, priceableParts, rateFromCost, sumPerUnit, type EstLine } from "@/lib/tender/estimates/rules";
import { budgetPartsForBoqLine } from "@/lib/tender/estimates/budgetParts";
import {
  buildLines, cleanOverhead, cleanRows, groupForItemType, isWorksheetName, priceFromTotal, rowsFromLines, summarise, worksheetMeta, worksheetName, WORKSHEET_TIPS,
  type WsRow, type WsStoredLine,
} from "./rules";

// Rate worksheet, the money rules, with exact figures. The reference case is BOQ line C1005, HDPE membrane 2.0 mm, 4,000 M2.

const row = (group: WsRow["group"], description: string, uom: string, qty_per_unit: number, rate: number, waste_pct = 0): WsRow => ({ group, description, uom, qty_per_unit, waste_pct, rate, product_id: null });
const C1005: WsRow[] = [
  row("materials", "HDPE liner 2.0 mm, delivered", "M2", 1, 22, 8),
  row("materials", "Welding rod", "kg", 0.02, 18),
  row("labour", "Liner crew", "hour", 0.12, 24),
  row("equipment", "Wedge welding machine", "hour", 0.05, 30),
  row("equipment", "Loader with operator", "hour", 0.01, 90),
  row("subcontract", "Seam testing, third party", "M2", 1, 1.2),
];
const asEst = (lines: readonly WsStoredLine[]): EstLine[] => lines.map((l, i) => ({
  id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`, code: l.code, description: l.description, uom: l.uom, qty: l.qty, waste_pct: l.waste_pct,
  unit_cost: l.unit_cost, cost_total: l.cost_total, component: l.component, wbs_code: l.wbs_code, product_id: l.product_id, custom_data: l.custom_data, updated_at: null,
}));

describe("C1005, HDPE membrane 2.0 mm, 4,000 M2", () => {
  const s = summarise({ rows: C1005, overheadPct: 10, boqQty: 4000, markupPct: 15 });

  it("every figure, to the cent", () => {
    expect(s.rowCosts).toEqual([95040, 1440, 11520, 6000, 3600, 4800]);
    expect(s.byGroup).toEqual({ materials: 96480, labour: 11520, equipment: 9600, subcontract: 4800 });
    expect(s.direct).toBe(122400);
    expect(s.overhead).toBe(12240);
    expect(s.total).toBe(134640);
    expect(s.cost_per_unit).toBe(33.66);
    expect(s.rate).toBe(38.71);
    expect(s.amount).toBe(154840);
    expect(s.problem).toBeNull();
  });

  it("the stored lines hold the quantity for the whole BOQ line, and add up to the cost", () => {
    const b = buildLines(C1005, 10, 4000);
    if (!b.ok) throw new Error(b.error);
    expect(b.lines.map((l) => l.qty)).toEqual([4000, 80, 480, 200, 40, 4000, 122400]);
    expect(b.lines.map((l) => l.component)).toEqual(["materials", "materials", "labour", "moulds", "moulds", "erection", "overhead"]);
    expect(b.lines.at(-1)).toMatchObject({ uom: "cost", unit_cost: 0.1, cost_total: 12240, code: "rw_overhead" });
    expect(b.lines.reduce((t, l) => t + Math.round(l.cost_total * 100), 0)).toBe(13464000);
    expect(b.lines.every((l) => l.wbs_code === "1" && l.source === "manual")).toBe(true);
  });

  it("is the same answer as the apply path's own functions on the stored lines", () => {
    const b = buildLines(C1005, 10, 4000);
    if (!b.ok) throw new Error(b.error);
    const lines = asEst(b.lines);
    const out = outputCost({ kind: "total" }, lines, null)!;
    const pu = costPerUnit({ basis: "total", out, boqQty: 4000, sharePct: 100 });
    if (!pu.ok) throw new Error(pu.reason);
    const cost = sumPerUnit([pu.perUnit]);
    expect(cost).toBe(s.cost_per_unit);
    expect(rateFromCost(cost, 15)).toBe(s.rate);
    // One part, so the whole estimate is one rate and the part picker is never forced on it.
    expect(priceableParts(lines)).toBe(1);
  });

  it("the contract budget reads it by resource type and adds up to the same cost", () => {
    const b = buildLines(C1005, 10, 4000);
    if (!b.ok) throw new Error(b.error);
    const parts = budgetPartsForBoqLine({
      boqQty: 4000, boq: { item_no: "C1005", description: "HDPE membrane 2.0 mm", unit: "M2", cost_code: null },
      links: [{ link: { output: "total", basis: "total", share_pct: 100, estimate_ref: "EST-0001", changed_since: false }, estimate: { ref: "EST-0001", lines: asEst(b.lines) } }],
    });
    expect(parts.lines.map((l) => l.resource_code)).toEqual(["11", "11", "31", "21", "21", "41", "51"]);
    expect(parts.amount).toBe(134640);
    expect(parts.warnings).toEqual([]);
  });

  it("reads back as the rows that were typed", () => {
    const b = buildLines(C1005, 10, 4000);
    if (!b.ok) throw new Error(b.error);
    expect(rowsFromLines(asEst(b.lines), 4000)).toEqual(C1005);
  });
});

describe("rounding", () => {
  it("an awkward quantity: three places on the quantity, cents on the cost, four places on the cost per unit, two on the rate", () => {
    const s = summarise({ rows: [row("materials", "Odd", "m", 0.3333, 7.77, 3.5)], overheadPct: 10, boqQty: 333, markupPct: 15 });
    expect(s.rowCosts).toEqual([892.57]);
    expect(s.overhead).toBe(89.26);
    expect(s.total).toBe(981.83);
    expect(s.cost_per_unit).toBe(2.9484);
    expect(s.rate).toBe(3.39);
    expect(s.amount).toBe(1128.87);
  });

  it("a half cent goes up, also where binary arithmetic falls just short", () => {
    // 1.005 x 100 is 100.49999 in binary; the cost is still 100.50.
    expect(summarise({ rows: [row("materials", "x", "m", 1, 1.005)], overheadPct: 0, boqQty: 100, markupPct: 0 }).total).toBe(100.5);
    expect(priceFromTotal(100.5, 100, 15)).toEqual({ ok: true, cost_per_unit: 1.005, rate: 1.16, amount: 116 });
  });

  it("a discount on the line lowers the amount, not the rate", () => {
    expect(priceFromTotal(134640, 4000, 15, 10)).toEqual({ ok: true, cost_per_unit: 33.66, rate: 38.71, amount: 139356 });
  });

  it("direct plus overhead is exactly the total over many small rows", () => {
    const rows = Array.from({ length: 150 }, (_, i) => row("materials", `r${i}`, "m", 0.0337, 1.37, 2.5));
    const s = summarise({ rows, overheadPct: 12.5, boqQty: 77, markupPct: 15 });
    expect(Math.round(s.direct * 100) + Math.round(s.overhead * 100)).toBe(Math.round(s.total * 100));
    expect(Math.round(s.rowCosts.reduce((t, n) => t + n, 0) * 100)).toBe(Math.round(s.direct * 100));
  });
});

describe("zero, empty and too large", () => {
  it("no rows and rows that cost nothing give no rate, with the reason", () => {
    expect(summarise({ rows: [], overheadPct: 10, boqQty: 4000, markupPct: 15 })).toMatchObject({ total: 0, rate: null, amount: null, problem: "That output has no cost yet" });
    expect(summarise({ rows: [row("labour", "Crew", "hour", 0, 24)], overheadPct: 10, boqQty: 4000, markupPct: 15 })).toMatchObject({ total: 0, overhead: 0, rate: null });
  });

  it("no overhead writes no overhead line", () => {
    const b = buildLines([row("labour", "Crew", "hour", 1, 24)], 0, 10);
    expect(b.ok && b.lines.length).toBe(1);
    expect(b.ok && b.total).toBe(240);
  });

  it("a line with no quantity cannot have a worksheet", () => {
    expect(buildLines(C1005, 10, 0)).toEqual({ ok: false, error: "The line has no quantity to build a rate for" });
    expect(summarise({ rows: C1005, overheadPct: 10, boqQty: 0, markupPct: 15 }).problem).toBe("The line has no quantity to build a rate for");
  });

  it("figures the columns cannot hold are refused, never clipped", () => {
    expect(buildLines([row("materials", "Huge", "m", 1_000_000, 999_999_999)], 10, 4000)).toEqual({ ok: false, error: "Row 1: that quantity or cost is too large" });
    expect(buildLines([row("materials", "Many", "m", 1_000_000, 1)], 10, 1_000_000_000).ok).toBe(false);
  });
});

describe("what a person typed", () => {
  const base = { group: "materials", description: "Liner", uom: "M2", qty_per_unit: 1, waste_pct: 8, rate: 22 };

  it("numbers may arrive as text; they are rounded to what is stored", () => {
    const out = cleanRows([{ ...base, qty_per_unit: "0.1234567", waste_pct: "8.555", rate: "22.12345", description: "  Liner   2 mm " }]);
    expect(out).toEqual({ ok: true, rows: [{ group: "materials", description: "Liner 2 mm", uom: "M2", qty_per_unit: 0.123457, waste_pct: 8.56, rate: 22.1235, product_id: null }] });
  });

  it("an empty row is dropped; a row with figures and no name is refused", () => {
    expect(cleanRows([{ group: "labour", description: "", qty_per_unit: 0, rate: "", waste_pct: null }, base])).toMatchObject({ ok: true, rows: [{ description: "Liner" }] });
    expect(cleanRows([{ ...base, description: " " }])).toEqual({ ok: false, error: "Row 1 needs a name" });
  });

  it.each([
    ["text for a quantity", { qty_per_unit: "abc" }, "Row 1: the quantity"],
    ["a negative quantity", { qty_per_unit: -1 }, "Row 1: the quantity"],
    ["scientific notation", { rate: "1e5" }, "Row 1: the rate"],
    ["infinity", { rate: Number.POSITIVE_INFINITY }, "Row 1: the rate"],
    ["an object", { rate: { $gt: 0 } }, "Row 1: the rate"],
    ["a rate above the limit", { rate: 1_000_000_000 }, "Row 1: the rate"],
    ["waste above 100", { waste_pct: 101 }, "Row 1: waste"],
    ["a group that does not exist", { group: "overhead" }, "Row 1: choose"],
    ["a library id that is not an id", { product_id: "1 or 1=1" }, "Row 1: that resource"],
  ])("%s is refused", (_n, over, starts) => {
    const out = cleanRows([{ ...base, ...over }]);
    expect(out.ok).toBe(false);
    expect(!out.ok && out.error.startsWith(starts)).toBe(true);
  });

  it("rows must be a list of at most 200", () => {
    expect(cleanRows("x").ok).toBe(false);
    expect(cleanRows(Array.from({ length: 201 }, () => base)).ok).toBe(false);
  });

  it("overhead is 0 to 100", () => {
    expect([cleanOverhead(10), cleanOverhead("12.555"), cleanOverhead(0), cleanOverhead(-1), cleanOverhead(101), cleanOverhead("x"), cleanOverhead(null)]).toEqual([10, 12.56, 0, null, null, null, null]);
  });
});

describe("names and marks", () => {
  it("a worksheet estimate is named for its line and found by its mark", () => {
    expect(worksheetName({ item_no: "C1005", description: "HDPE membrane 2.0 mm" })).toBe("Rate worksheet C1005 HDPE membrane 2.0 mm");
    expect(isWorksheetName("Rate worksheet C1005")).toBe(true);
    expect(isWorksheetName("Pipe run")).toBe(false);
    expect(worksheetMeta({ rate_worksheet: { v: 1, boq_line_id: "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA", overhead_pct: 10, boq_qty: 4000 } })).toEqual({ v: 1, boq_line_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", overhead_pct: 10, boq_qty: 4000 });
    expect([worksheetMeta(null), worksheetMeta({}), worksheetMeta({ rate_worksheet: { boq_line_id: "x" } })]).toEqual([null, null, null]);
  });

  it("a product starts in the group its item type suggests", () => {
    expect([groupForItemType("service"), groupForItemType("tool_equipment"), groupForItemType("raw_material"), groupForItemType(null)]).toEqual(["labour", "equipment", "materials", "materials"]);
  });

  it("a line added on the estimate screen is read per unit from the saved quantity", () => {
    const l: EstLine = { id: "x", code: "m1", description: "Sand", uom: "M3", qty: 80, waste_pct: 5, unit_cost: 48, cost_total: 4032, component: "erection", wbs_code: null, product_id: null, custom_data: null, updated_at: null };
    expect(rowsFromLines([l], 4000)).toEqual([{ group: "subcontract", description: "Sand", uom: "M3", qty_per_unit: 0.02, waste_pct: 5, rate: 48, product_id: null }]);
  });

  it("every explanation is short enough for the i", () => {
    for (const [key, text] of Object.entries(WORKSHEET_TIPS)) expect(tipTextProblems(text), key).toEqual([]);
  });
});
