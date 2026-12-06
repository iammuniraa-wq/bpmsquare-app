import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import readXlsxFile from "read-excel-file/node";
import mammoth from "mammoth";
import { describe, expect, it } from "vitest";
import { messyWorkbook } from "@/lib/tender/boq/testing/workbooks";
import { loadWorkbook } from "@/lib/tender/boq/workbook";
import { writePricedWorkbook } from "@/lib/tender/boq/write";
import { parseSpreadsheetBuffer } from "@/lib/sales/spreadsheetServer";
import { readScheduleTable } from "@/lib/estimator/schedule";
import { convertFile } from "@/lib/estimator/intakeFiles/convert";
import { OfficeFileError, safeDocx, safeXlsx } from "./officeGuard";

async function plainBook(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Sheet1");
  ws.addRow(["Item", "Qty"]);
  ws.addRow(["Pipe & <fittings>", 10]);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

async function patch(bytes: Buffer, part: string, change: (xml: string) => string): Promise<Buffer> {
  const zip = await JSZip.loadAsync(bytes);
  const xml = await zip.file(part)!.async("string");
  const next = change(xml);
  expect(next).not.toBe(xml);
  zip.file(part, next);
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

const SHEET = "xl/worksheets/sheet1.xml";
const afterData = (extra: string) => (xml: string) => xml.replace("</sheetData>", `</sheetData>${extra}`);
const openAll = async (bytes: Buffer) => {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(bytes as unknown as ArrayBuffer);
  return wb;
};

const quickly = async (work: () => Promise<unknown>) => {
  const from = Date.now();
  await work();
  expect(Date.now() - from).toBeLessThan(5_000);
};

describe("hostile spreadsheets are cut down before a parser sees them", () => {
  it("a merge over the whole sheet", async () => {
    const bad = await patch(await plainBook(), SHEET, afterData('<mergeCells count="2"><mergeCell ref="A1:XFD1048576"/><mergeCell ref="C5000:XFD1048576"/></mergeCells>'));
    for (const purpose of ["values", "roundtrip"] as const) {
      await quickly(async () => {
        const wb = await openAll(safeXlsx(bad, purpose));
        expect(wb.worksheets[0].rowCount).toBeLessThan(1_100);
      });
    }
  });

  it("a validation over the whole sheet, also behind a namespace prefix", async () => {
    const bad = await patch(await plainBook(), SHEET, afterData('<dataValidations count="1"><dataValidation type="list" sqref="A1:XFD1048576" x:sqref="A1:XFD1048576"><formula1>"a,b"</formula1></dataValidation></dataValidations>'));
    for (const purpose of ["values", "roundtrip"] as const) {
      await quickly(async () => { await openAll(safeXlsx(bad, purpose)); });
    }
  });

  it("defined names over the whole sheet", async () => {
    const bad = await patch(await plainBook(), "xl/workbook.xml", (x) => x.replace("</sheets>", "</sheets><definedNames><definedName name=\"big\">Sheet1!$A$1:$XFD$1048576</definedName></definedNames>"));
    for (const purpose of ["values", "roundtrip"] as const) {
      await quickly(async () => { await openAll(safeXlsx(bad, purpose)); });
    }
  });

  it("a column span and a declared size of the whole sheet", async () => {
    let bad = await patch(await plainBook(), SHEET, (x) => x.replace("<sheetData>", '<cols><col min="1" max="2000000000" width="9" customWidth="1"/></cols><sheetData>'));
    bad = await patch(bad, SHEET, (x) => x.replace(/<dimension ref="[^"]*"\/>/, '<dimension ref="A1:XFD1048576"/>'));
    await quickly(async () => {
      const safe = safeXlsx(bad, "dense");
      const sheets = (await readXlsxFile(safe)) as unknown as { data: unknown[][] }[];
      expect(sheets[0].data.length).toBe(2);
      await openAll(safeXlsx(bad, "roundtrip"));
    });
  });

  it("a zip that expands far past its size is refused with a clear message", async () => {
    const bad = await patch(await plainBook(), SHEET, (x) => x.replace("</sheetData>", `</sheetData><!--${" ".repeat(110 * 1024 * 1024)}-->`));
    expect(bad.length).toBeLessThan(2 * 1024 * 1024);
    await quickly(async () => {
      expect(() => safeXlsx(bad, "values")).toThrow(/too large to open safely/);
    });
  }, 30_000);

  it("entity definitions and files that are not zips are refused", async () => {
    const dtd = await patch(await plainBook(), SHEET, (x) => x.replace("<worksheet", '<!DOCTYPE a [<!ENTITY b "bbbb">]><worksheet'));
    expect(() => safeXlsx(dtd, "values")).toThrow(OfficeFileError);
    expect(() => safeXlsx(Buffer.from("PK not really a zip"), "values")).toThrow(OfficeFileError);
  });

  it("the same sheet listed again and again is refused", async () => {
    const bad = await patch(await plainBook(), "xl/workbook.xml", (x) => x.replace(/(<sheet [^>]*\/>)/, "$1$1$1"));
    expect(() => safeXlsx(bad, "values")).toThrow(/too many sheets/);
  });

  it("a value far outside the table is named for the dense reader and still opens for the others", async () => {
    const bad = await patch(await plainBook(), SHEET, (x) => x.replace("</sheetData>", '<row r="1048576"><c r="XFD1048576"><v>1</v></c></row></sheetData>'));
    expect(() => safeXlsx(bad, "dense")).toThrow(/XFD1048576/);
    await quickly(async () => { await openAll(safeXlsx(bad, "values")); });
  });
});

describe("honest spreadsheets keep working", () => {
  /** Whole-column validation, a formatted cell and a stray space far down: what real tender and import files carry. */
  async function untidy(): Promise<Buffer> {
    const bytes = await patch(await plainBook(), SHEET, afterData('<dataValidations count="1"><dataValidation type="list" allowBlank="1" sqref="B2:B1048576"><formula1>"1,10"</formula1></dataValidation></dataValidations>'));
    return patch(bytes, SHEET, (x) => x.replace("</sheetData>", '<row r="90000"><c r="C90000" s="0"/></row><row r="95000"><c r="A95000" t="str"><v> </v></c></row></sheetData>'));
  }

  it("the dense reader sees only the table", async () => {
    const parsed = await parseSpreadsheetBuffer(await untidy(), "lines.xlsx");
    expect(parsed.headers).toEqual(["Item", "Qty"]);
    expect(parsed.rows).toEqual([["Pipe & <fittings>", "10"]]);
  });

  it("formatting far down is not counted as schedule rows", async () => {
    const bytes = await patch(await plainBook(), SHEET, (x) => x.replace("</sheetData>", '<row r="90000" s="0" customFormat="1"><c r="C90000" s="0"/></row></sheetData>'));
    const table = await readScheduleTable(bytes, "s.xlsx");
    expect(table).toHaveLength(2);
  });

  it("a messy client BOQ reads the same as without the guard", async () => {
    const original = await messyWorkbook();
    const plain = await openAll(original);
    for (const purpose of ["values", "roundtrip"] as const) {
      const safe = await openAll(safeXlsx(original, purpose));
      expect(safe.worksheets.map((w) => w.name)).toEqual(plain.worksheets.map((w) => w.name));
      for (const ws of plain.worksheets) {
        const other = safe.getWorksheet(ws.name)!;
        ws.eachRow({ includeEmpty: false }, (row, r) => row.eachCell({ includeEmpty: false }, (cell, c) => expect(other.getCell(r, c).value).toEqual(cell.value)));
      }
    }
  });

  it("writing a priced file back keeps the formatting, merges and a bounded validation", async () => {
    const original = await patch(await messyWorkbook(), SHEET, (x) => x.replace("</mergeCells>", '</mergeCells><dataValidations count="1"><dataValidation type="decimal" sqref="F8:F1048576"><formula1>0</formula1></dataValidation></dataValidations>'));
    const out = await writePricedWorkbook(original, {
      sheet: "BOQ Bill 1", header_row: 6, qty_col: 4, rate_col: 6, amount_col: 7, added: false, total_row: 15, first_row: 8, last_row: 14,
      rows: [{ row_no: 8, rate: 20, amount: 24000 }],
    });
    const wb = await loadWorkbook(out, "roundtrip");
    const ws = wb.getWorksheet("BOQ Bill 1")!;
    expect(ws.getCell("F8").value).toBe(20);
    expect(ws.getCell("A1").isMerged).toBe(true);
    expect(ws.getCell("D6").fill).toMatchObject({ fgColor: { argb: "FFFFFF00" } });
    expect(ws.getColumn(2).width).toBe(48);
    expect(ws.getCell("F9").dataValidation?.type).toBe("decimal");
  });
});

describe("Word files", () => {
  async function docx(body: string): Promise<Buffer> {
    const zip = new JSZip();
    zip.file("[Content_Types].xml", '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>');
    zip.file("word/document.xml", `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`);
    return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
  }

  it("a normal document reads", async () => {
    const bytes = await docx("<w:p><w:r><w:t>Supply 10 valves &amp; 2 pumps</w:t></w:r></w:p>");
    const r = await mammoth.extractRawText({ buffer: safeDocx(bytes) });
    expect(r.value.trim()).toBe("Supply 10 valves & 2 pumps");
  });

  it("a document that expands into millions of elements is refused with a clear message", async () => {
    const bytes = await docx("<w:p/>".repeat(600_000));
    await quickly(async () => {
      expect(() => safeDocx(bytes)).toThrow(/Word file is too large/);
      const result = await convertFile("a.docx", "docx", bytes);
      expect(result).toMatchObject({ ok: false, note: expect.stringMatching(/too large to open safely/) });
    });
  }, 30_000);
});

describe("no office parser is called without the pre-check", () => {
  const CALL = /\.xlsx\.(load|read|readFile)\(|readXlsxFile\(|mammoth\.(extractRawText|convertToHtml|convertToMarkdown)\(/;
  // The browser's own reading of a file the person picked: it runs on their machine.
  const BROWSER_ONLY = new Set(["src/lib/import/parse.ts"]);

  const files = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) return e.name === "testing" || e.name === "testShims" ? [] : files(full);
      return /\.(ts|tsx)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [full] : [];
    });

  it("every call passes safeXlsx or safeDocx", () => {
    const root = path.resolve(__dirname, "../../..");
    const bare: string[] = [];
    let calls = 0;
    for (const file of files(path.join(root, "src"))) {
      const rel = path.relative(root, file).replace(/\\/g, "/");
      if (BROWSER_ONLY.has(rel)) continue;
      const lines = readFileSync(file, "utf8").split("\n");
      lines.forEach((line, i) => {
        if (!CALL.test(line) || /^\s*(\/\/|\*)/.test(line)) return;
        calls++;
        // The argument may sit on the following line or two.
        if (!/safe(Xlsx|Docx)\(/.test(lines.slice(i, i + 3).join("\n"))) bare.push(`${rel}:${i + 1}`);
      });
    }
    expect(calls).toBeGreaterThanOrEqual(7);
    expect(bare).toEqual([]);
  }, 180_000);
});
