import { describe, expect, it } from "vitest";
import { findListHeader, LIST_EXAMPLE_CSV, parseList, readListDate, readQty, type ListItem } from "./importList";
import { parseCsv } from "@/lib/drawings/schedule";

const TODAY = "2026-12-21";
const items: ListItem[] = [
  { id: "i1", sku: "IPL-1001", lock: null, lock_why: null },
  { id: "i2", sku: "IPL-1002", lock: null, lock_why: null },
  { id: "i3", sku: "WP 7", lock: "draft", lock_why: "its drawing is not approved" },
  { id: "i4", sku: "A-1", lock: null, lock_why: null },
  { id: "i5", sku: "A1", lock: null, lock_why: null },
];
const run = (g: unknown[][]) => { const r = parseList(g, items, TODAY); if (!r.ok) throw new Error(r.error); return r; };

describe("header", () => {
  it("is found below title rows, by many names", () => {
    const h = findListHeader([["Weekly list"], [], ["Panel No.", "Pieces", "Casting Table", "Casting date"], ["x"]]);
    expect(h).toEqual({ row: 2, cols: { code: 0, qty: 1, date: 3, mould: 2 } });
  });
  it("never gives one column to two fields", () => {
    expect(findListHeader([["Code", "Code date"]])?.cols).toEqual({ code: 0, date: 1 });
  });
  it("is null without a code column", () => {
    expect(findListHeader([["Qty", "Date"], ["1", "x"]])).toBeNull();
    expect(findListHeader([])).toBeNull();
  });
  it("takes the row that names the most columns", () => {
    expect(findListHeader([["Mark"], ["Mark", "Qty", "Date"]])?.row).toBe(1);
  });
});

describe("readQty", () => {
  it("reads figures, words and piece x of y", () => {
    expect(readQty(3)).toEqual({ qty: 3 });
    expect(readQty("3")).toEqual({ qty: 3 });
    expect(readQty(" 4 pcs ")).toEqual({ qty: 4 });
    expect(readQty("2.0")).toEqual({ qty: 2 });
    expect(readQty("1/5")).toEqual({ qty: 1 });
    expect(readQty("3 of 5")).toEqual({ qty: 1 });
    expect(readQty(null)).toEqual({ qty: 1 });
    expect(readQty("")).toEqual({ qty: 1 });
  });
  it("refuses what is not a quantity", () => {
    for (const v of [0, -2, 2.5, "abc", "6/5", "0/5", 1e9, "1e9", NaN, true, {}, "=1+1", "3.5"]) expect(readQty(v).qty).toBeNull();
  });
});

describe("readListDate", () => {
  it("reads serials, ISO, day first and words", () => {
    expect(readListDate(46383, TODAY).day).toBe("2026-12-27");
    expect(readListDate("46383", TODAY).day).toBe("2026-12-27");
    expect(readListDate("2026-12-27", TODAY).day).toBe("2026-12-27");
    expect(readListDate("2026-12-27T00:00:00.000Z", TODAY).day).toBe("2026-12-27");
    expect(readListDate("27/12/2026", TODAY).day).toBe("2026-12-27");
    expect(readListDate("27 Dec 2026", TODAY).day).toBe("2026-12-27");
  });
  it("empty is fine, rubbish is flagged, a weekday alone is not read", () => {
    expect(readListDate("", TODAY)).toEqual({ day: null, bad: false });
    expect(readListDate(null, TODAY)).toEqual({ day: null, bad: false });
    for (const v of ["soon", "31/02/2026", "monday", 12, -5, NaN, true, {}]) expect(readListDate(v, TODAY)).toEqual({ day: null, bad: true });
  });
});

describe("parseList", () => {
  it("matches ignoring case, spaces and dashes and keeps the row number", () => {
    const r = run([["Title"], ["Element", "Qty", "Mould", "Date"], ["ipl 1001", 2, "14A", 46383], ["IPL1002", "1/5", "", ""]]);
    expect(r.rows).toEqual([
      { row: 3, sku: "ipl 1001", qty: 2, mould: "14A", date: "2026-12-27", item_id: "i1", note: null },
      { row: 4, sku: "IPL1002", qty: 1, mould: null, date: null, item_id: "i2", note: null },
    ]);
    expect(r).toMatchObject({ matched: 2, unmatched: 0, columns: { code: "Element", qty: "Qty", mould: "Mould", date: "Date" } });
  });
  it("gives the reason for each row that does not match", () => {
    const r = run([["Item", "Qty", "Date"], ["NOPE", 1, ""], ["wp-7", 1, ""], ["a 1", 1, ""], ["", 3, ""], ["IPL-1001", "many", ""], ["IPL-1001", 1, "someday-1"]]);
    expect(r.rows.map((x) => x.note)).toEqual([
      "No item with the code NOPE", "WP 7: its drawing is not approved", expect.stringMatching(/More than one item looks like a 1: A-1, A1/), "No element code on this row", "Quantity is not a number", "The day was not understood, so no day is used",
    ]);
    expect(r.rows.map((x) => x.item_id)).toEqual([null, null, null, null, null, "i1"]);
    expect(r).toMatchObject({ matched: 1, unmatched: 5 });
  });
  it("reads a formula-looking cell as plain text, never as a formula", () => {
    const r = run([["Item"], ["=HYPERLINK(\"http://x\")"], ["@SUM(1)"], ["+cmd|' /C calc'!A0"]]);
    expect(r.rows.every((x) => x.item_id === null && x.note?.startsWith("No item"))).toBe(true);
  });
  it("copes with blanks, short rows, numbers and odd cell types", () => {
    const r = run([["Item", "Qty"], [], [null, null], [1001], [{}, 2], ["IPL-1002"]]);
    expect(r.rows.map((x) => x.sku)).toEqual(["1001", "", "IPL-1002"]);
    expect(r.rows[2]).toMatchObject({ qty: 1, item_id: "i2" });
  });
  it("refuses a file with no code column, no rows or too many rows", () => {
    expect(parseList([["Qty", "Date"], [1, 2]], items, TODAY)).toMatchObject({ ok: false, error: expect.stringContaining("element code") });
    expect(parseList([["Item"]], items, TODAY)).toMatchObject({ ok: false, error: expect.stringContaining("no rows") });
    expect(parseList([["Item"], ...Array.from({ length: 5001 }, () => ["IPL-1001"])], items, TODAY)).toMatchObject({ ok: false, error: expect.stringContaining("5,000") });
    expect(parseList([["Item"], ...Array.from({ length: 5000 }, () => ["IPL-1001"])], items, TODAY)).toMatchObject({ ok: true, matched: 5000 });
  });
  it("cuts a very long code and keeps the row useful", () => {
    const r = run([["Item"], ["Z".repeat(500)]]);
    expect(r.rows[0].sku.length).toBe(120);
  });
  it("reads the example file and a CSV with a BOM and semicolons", () => {
    expect(run(parseCsv(LIST_EXAMPLE_CSV)).matched).toBe(2);
    const r = run(parseCsv("\uFEFFItem;Quantity;Table\r\nIPL-1001;2;14 a\r\n"));
    expect(r.rows[0]).toMatchObject({ item_id: "i1", qty: 2, mould: "14 a" });
  });
});
