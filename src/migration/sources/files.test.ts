import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { deflateRawSync } from "node:zlib";
import readXlsxFile from "read-excel-file/node";
import { OBJECT_IDS } from "../contract";
import { OBJECTS } from "../model/objects";
import { FILE_LIMITS, FileError, matchColumns, parseFile, templateFile } from "./files";
import { decodeText } from "./filesCsv";

const enc = (s: string) => new TextEncoder().encode(s);
const csv = (s: string) => parseFile(enc(s), "x.csv");

async function xlsx(rows: unknown[][], second?: unknown[][]): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  const a = wb.addWorksheet("A");
  rows.forEach((r) => a.addRow(r));
  if (second) { const b = wb.addWorksheet("B"); second.forEach((r) => b.addRow(r)); }
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

describe("csv", () => {
  it("reads comma, semicolon and tab files", async () => {
    for (const d of [",", ";", "\t"]) {
      const r = await csv(`Number${d}Name\n1${d}Ann\n2${d}Bob\n`);
      expect(r.columns).toEqual(["Number", "Name"]);
      expect(r.rows).toEqual([{ Number: "1", Name: "Ann" }, { Number: "2", Name: "Bob" }]);
    }
  });
  it("handles quotes, separators and line breaks inside quotes, and doubled quotes", async () => {
    const r = await csv('Name;Note\r\n"Smith; John";"line1\nline2"\r\n"He said ""hi""";x\r\n');
    expect(r.rows).toEqual([{ Name: "Smith; John", Note: "line1\nline2" }, { Name: 'He said "hi"', Note: "x" }]);
  });
  it("respects a semicolon that sits in quotes when it picks the separator", async () => {
    const r = await csv('"a;b","c;d"\n1,2\n');
    expect(r.columns).toEqual(["a;b", "c;d"]);
  });
  it("honours an Excel sep= line", async () => {
    const r = await csv("sep=|\nA|B\n1|2\n");
    expect(r.rows).toEqual([{ A: "1", B: "2" }]);
  });
  it("turns empty cells into null and skips blank lines", async () => {
    const r = await csv("A,B\n1,\n\n,\n2,x\n");
    expect(r.rows).toEqual([{ A: "1", B: null }, { A: "2", B: "x" }]);
  });
  it("pads short rows and refuses data under a column without a heading", async () => {
    expect((await csv("A,B,C\n1\n")).rows).toEqual([{ A: "1", B: null, C: null }]);
    await expect(csv("A,B\n1,2,3\n")).rejects.toThrow(/no heading/);
  });
  it("ignores empty trailing heading columns", async () => {
    const r = await csv("A,B,,\n1,2,,\n");
    expect(r.columns).toEqual(["A", "B"]);
  });
  it("reads UTF-8 with and without BOM, UTF-16 and Windows-1252", async () => {
    const utf8 = enc("Name\nZoë\n");
    expect((await parseFile(utf8, "a.csv")).rows[0].Name).toBe("Zoë");
    const bom = new Uint8Array([0xef, 0xbb, 0xbf, ...utf8]);
    const rb = await parseFile(bom, "a.csv");
    expect(rb.columns).toEqual(["Name"]);
    const le = new Uint8Array([0xff, 0xfe, ...Buffer.from("Name\nZoë\n", "utf16le")]);
    expect((await parseFile(le, "a.csv")).rows[0].Name).toBe("Zoë");
    const be = Buffer.from("Name\nZoë\n", "utf16le");
    be.swap16();
    expect((await parseFile(new Uint8Array([0xfe, 0xff, ...be]), "a.csv")).rows[0].Name).toBe("Zoë");
    const noBom = new Uint8Array(Buffer.from("Name\nZoë\n", "utf16le"));
    expect((await parseFile(noBom, "a.csv")).rows[0].Name).toBe("Zoë");
    const win = new Uint8Array([...enc("Name\nZo"), 0xeb, 0x0a]);
    expect((await parseFile(win, "a.csv")).rows[0].Name).toBe("Zoë");
    expect(decodeText(win)).toContain("Zoë");
  });
  it("gives clear errors for empty, duplicate and missing headings", async () => {
    await expect(csv("A,A\n1,2\n")).rejects.toThrow(/"A" is used twice/);
    await expect(csv("A,a\n1,2\n")).rejects.toThrow(/used twice/);
    await expect(csv("A,,C\n1,2,3\n")).rejects.toThrow(/Column 2 has no heading/);
    await expect(parseFile(new Uint8Array(0), "a.csv")).rejects.toThrow(/empty/);
    await expect(csv('A\n"open\n')).rejects.toThrow(/never closed/);
    await expect(parseFile(new Uint8Array([0, 1, 2, 0, 0, 0, 7, 0, 0, 0, 0, 0]), "a.csv")).rejects.toBeInstanceOf(FileError);
  });
  it("refuses other file types", async () => {
    await expect(parseFile(enc("hello"), "a.pdf")).rejects.toThrow(/Excel file .* or a CSV/);
    await expect(parseFile(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 1, 2, 3, 4, 5]), "a.xls")).rejects.toThrow(/\.xls/);
  });
  it("stops at the row limit", async () => {
    const lines = ["A"];
    for (let i = 0; i <= FILE_LIMITS.maxRows; i++) lines.push("1");
    await expect(csv(lines.join("\n"))).rejects.toThrow(/more than 200,000 rows/);
  });
  it("refuses a file over the size limit", async () => {
    await expect(parseFile(new Uint8Array(FILE_LIMITS.maxBytes + 1), "a.csv")).rejects.toThrow(/20 MB/);
  });
});

describe("xlsx", () => {
  it("reads the first sheet by heading, with numbers, dates and text", async () => {
    const bytes = await xlsx([["Number", "Amount", "Date", "Flag", "Note"], ["A1", 12.5, new Date(Date.UTC(2026, 11, 31)), true, "  hi  "], ["A2", 3, null, false, null]], [["Other"], ["x"]]);
    const r = await parseFile(bytes, "data.xlsx");
    expect(r.columns).toEqual(["Number", "Amount", "Date", "Flag", "Note"]);
    expect(r.rows[0]).toEqual({ Number: "A1", Amount: 12.5, Date: "2026-12-31", Flag: true, Note: "hi" });
    expect(r.rows[1]).toEqual({ Number: "A2", Amount: 3, Date: null, Flag: false, Note: null });
  });
  it("skips blank leading rows and an empty first sheet", async () => {
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet("empty");
    const s = wb.addWorksheet("data");
    s.addRow([]);
    s.addRow(["A", "B"]);
    s.addRow([1, 2]);
    const r = await parseFile(new Uint8Array(await wb.xlsx.writeBuffer()), "x.xlsx");
    expect(r.rows).toEqual([{ A: 1, B: 2 }]);
  });
  it("gives the same clear heading errors", async () => {
    await expect(parseFile(await xlsx([["A", "A"], [1, 2]]), "x.xlsx")).rejects.toThrow(/used twice/);
    await expect(parseFile(await xlsx([["A", null, "C"], [1, 2, 3]]), "x.xlsx")).rejects.toThrow(/Column 2 has no heading/);
  });
  it("refuses a zip that expands too far, before the reader sees it", async () => {
    const big = Buffer.alloc(FILE_LIMITS.maxPartBytes + 1024, 0x41);
    const packed = deflateRawSync(big);
    const name = Buffer.from("xl/worksheets/sheet1.xml");
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(packed.length, 18); lh.writeUInt32LE(big.length, 22); lh.writeUInt16LE(name.length, 26);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(8, 10); cd.writeUInt32LE(packed.length, 20); cd.writeUInt32LE(big.length, 24); cd.writeUInt16LE(name.length, 28); cd.writeUInt32LE(0, 42);
    const local = Buffer.concat([lh, name, packed]);
    const dir = Buffer.concat([cd, name]);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(local.length, 16);
    await expect(parseFile(new Uint8Array(Buffer.concat([local, dir, end])), "bomb.xlsx")).rejects.toThrow(/expands to far more/);
  });
  it("says so when a .xlsx is not a zip", async () => {
    await expect(parseFile(enc("not a zip"), "x.xlsx")).rejects.toThrow(/not a real .xlsx/);
  });
});

describe("templateFile", { timeout: 90_000 }, () => {
  const sheetsOf = new Map<string, Promise<{ data: string[][] }[]>>();
  const read = (id: (typeof OBJECTS)[number]["id"]) => {
    if (!sheetsOf.has(id)) sheetsOf.set(id, templateFile(id).then((b) => readXlsxFile(Buffer.from(b)) as unknown as Promise<{ data: string[][] }[]>));
    return sheetsOf.get(id)!;
  };
  it("has a sheet of headings with the required ones marked, and an example sheet", async () => {
    for (const def of OBJECTS) {
      const sheets = await read(def.id);
      expect(sheets).toHaveLength(2);
      expect(sheets[0].data).toHaveLength(1);
      expect(sheets[0].data[0]).toEqual(def.fields.map((f) => (f.required ? `${f.label} *` : f.label)));
      expect(sheets[1].data[1]).toHaveLength(def.fields.length);
    }
  });
  it("lists the allowed account and item types", async () => {
    const dump = async (id: "main_accounts" | "items") => JSON.stringify((await read(id))[1].data);
    expect(await dump("main_accounts")).toContain("balance_sheet, revenue, expense, heading, total");
    expect(await dump("items")).toContain("stock, service");
  });
  it("matches every one of its own headings back to its field", async () => {
    for (const def of OBJECTS) {
      const sheets = await read(def.id);
      const m = matchColumns(def.id, sheets[0].data[0]);
      for (const f of def.fields) expect(m[f.id], `${def.id}.${f.id}`).toBe(f.required ? `${f.label} *` : f.label);
    }
  });
  it("neutralises formula cells", async () => {
    const { neutralise } = await import("./filesTemplate");
    expect(neutralise("=1+1")).toBe("'=1+1");
    expect(neutralise("-5")).toBe("'-5");
    expect(neutralise("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(neutralise("+1")).toBe("'+1");
    expect(neutralise("plain")).toBe("plain");
    expect(neutralise(5)).toBe(5);
  });
});

describe("matchColumns", () => {
  it("knows AX, NAV and GP names", () => {
    expect(matchColumns("customers", ["AccountNum", "Name", "CustGroup", "Currency", "PaymTermId", "CreditMax"])).toMatchObject({
      number: "AccountNum", name: "Name", group: "CustGroup", currency: "Currency", payment_terms: "PaymTermId", credit_limit: "CreditMax",
    });
    expect(matchColumns("customers", ["No.", "Name", "Customer Posting Group", "Payment Terms Code", "VAT Registration No."])).toMatchObject({
      number: "No.", group: "Customer Posting Group", payment_terms: "Payment Terms Code", tax_number: "VAT Registration No.",
    });
    expect(matchColumns("vendors", ["VENDORID", "VENDNAME", "VNDCLSID", "PYMTRMID"])).toMatchObject({ number: "VENDORID", name: "VENDNAME", group: "VNDCLSID", payment_terms: "PYMTRMID" });
    expect(matchColumns("items", ["ItemId", "ItemName", "ItemGroupId", "UnitId"])).toMatchObject({ number: "ItemId", name: "ItemName", group: "ItemGroupId", unit: "UnitId" });
    expect(matchColumns("main_accounts", ["MainAccountId", "Name", "MainAccountType"]).type).toBe("MainAccountType");
    expect(matchColumns("sales_order_lines", ["SalesId", "LineNum", "ItemId", "Name", "RemainSalesPhysical"])).toMatchObject({
      order: "SalesId", line: "LineNum", item: "ItemId", description: "Name", quantity: "RemainSalesPhysical",
    });
  });
  it("ignores case, spaces and punctuation, and uses a heading once", () => {
    const m = matchColumns("customers", ["ACCOUNT_NUM", "customer name", "E-Mail", "Extra"]);
    expect(m.number).toBe("ACCOUNT_NUM");
    expect(m.name).toBe("customer name");
    expect(m.email).toBe("E-Mail");
    expect(Object.values(m).filter((v) => v === "Extra")).toHaveLength(0);
    const twice = matchColumns("bank_balances", ["Balance"]);
    expect(Object.values(twice).filter((v) => v === "Balance")).toHaveLength(1);
  });
  it("returns every field, null where nothing fits, for every object", () => {
    for (const id of OBJECT_IDS) {
      const m = matchColumns(id, ["Zzz"]);
      expect(Object.keys(m).sort()).toEqual(OBJECTS.find((o) => o.id === id)!.fields.map((f) => f.id).sort());
      expect(Object.values(m).every((v) => v === null)).toBe(true);
    }
  });
  it("lets an exact label beat an alias", () => {
    expect(matchColumns("customers", ["Name", "Description"]).name).toBe("Name");
  });
});
