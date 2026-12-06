import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { isTypedKey, planTypedAdoption, TYPED_SOURCE_NAME } from "./typed";

const line = (id: string, over: Partial<Parameters<typeof planTypedAdoption>[1][number]> = {}) => ({ id, sl_no: null, description: `Line ${id}`, uom: "m2", qty: 10, ...over });

describe("typed lines get a BOQ row", () => {
  it("a tender with only typed lines gets one row each, in deal order, so an estimate can price them", () => {
    const plan = planTypedAdoption([], [line("a", { sl_no: "1" }), line("b"), line("c", { sl_no: " 3 " })]);
    expect(plan.map((p) => [p.line_id, p.row_no, p.item_no])).toEqual([["a", 1, "1"], ["b", 2, null], ["c", 3, "3"]]);
    expect(plan.every((p) => isTypedKey(p.item_key))).toBe(true);
    expect(new Set(plan.map((p) => p.item_key)).size).toBe(3);
  });

  it("the Costing tab case: four rows from the client's file plus one typed line is five rows, and only the typed one is adopted", () => {
    const rows = [1, 2, 3, 4].map((n) => ({ line_id: `file-${n}`, row_no: n }));
    const lines = [...rows.map((r) => line(r.line_id!)), line("typed-1", { sl_no: "ZT-1" })];
    const plan = planTypedAdoption(rows, lines);
    expect(plan).toHaveLength(1);
    expect(plan[0]).toMatchObject({ line_id: "typed-1", row_no: 5, item_no: "ZT-1", file_qty: 10, file_uom: "m2" });
    // After adopting, every line the Costing tab counts has a row, so a second run adds nothing.
    const after = [...rows, { line_id: "typed-1", row_no: 5 }];
    expect(planTypedAdoption(after, lines)).toEqual([]);
  });

  it("leaves out alternatives (break lines) and lines switched off, which Costing does not count either", () => {
    const plan = planTypedAdoption([], [line("a"), line("b", { break_of: "a" }), line("c", { is_selected: false })]);
    expect(plan.map((p) => p.line_id)).toEqual(["a"]);
  });

  it("numbers after the highest existing row, and reads a quantity that is not a number as 0", () => {
    const plan = planTypedAdoption([{ line_id: "x", row_no: 40 }], [line("x"), line("y", { qty: "abc" })]);
    expect(plan).toEqual([expect.objectContaining({ line_id: "y", row_no: 41, file_qty: 0 })]);
  });

  it("a revised upload never touches typed rows: they are not read as part of the client's file", () => {
    expect(isTypedKey("typed:abc")).toBe(true);
    expect(isTypedKey("1")).toBe(false);
    const server = readFileSync(path.resolve(__dirname, "server.ts"), "utf8").replace(/\r\n/g, "\n");
    expect(server).toMatch(/const existing = rows\.filter\(\(b\) => !isTypedKey\(b\.item_key\)\)/);
  });

  it("the BOQ row is made where estimates and pricing read it, not only on one screen", () => {
    const server = readFileSync(path.resolve(__dirname, "server.ts"), "utf8").replace(/\r\n/g, "\n");
    const bundles = server.slice(server.indexOf("export async function bundles("));
    expect(bundles.slice(0, bundles.indexOf("loadCurrentSource"))).toContain("await adoptTypedLines(r);");
    // The BOQ screen only adopts when a source exists; a read never creates one, and the typed-lines source keeps the typed-lines screen.
    expect(server).toMatch(/adoptTypedLines\(r, \{ makeSource: false \}\)/);
    expect(server).toMatch(/source\.sheet_name === TYPED_SOURCE_NAME\) return empty/);
    // No workbook behind a typed source: the priced file is refused with its own words, the answer sheet is not.
    expect(server).toMatch(/source\.sheet_name === TYPED_SOURCE_NAME\) return \{ ok: false, status: 422, error: "These lines were typed in/);
    expect(TYPED_SOURCE_NAME).toBe("Typed lines");
  });

  it("the insert carries the tenant and the deal, and the source is made through the one shared writer", () => {
    const server = readFileSync(path.resolve(__dirname, "server.ts"), "utf8").replace(/\r\n/g, "\n");
    const adopt = server.slice(server.indexOf("export async function adoptTypedLines"), server.indexOf("export async function bundles("));
    expect(adopt).toMatch(/tenant_id: tenantId, opportunity_id: opp\.id, source_id: source!\.id/);
    expect(adopt).toContain("insertDwSource(r, { fileName: TYPED_SOURCE_NAME");
  });
});
