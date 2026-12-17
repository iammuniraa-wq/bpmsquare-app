// Excel and CSV files as an old system: any system, as long as someone can export to a file.
import { OfficeFileError, safeXlsx } from "../host/office";
import readXlsxFile from "read-excel-file/node";
import type { Scalar, SourceRow } from "../contract";
import { decodeText, detectDelimiter, parseCsvText } from "./filesCsv";
import { FILE_LIMITS, FileError, checkSize, guardXlsx } from "./filesGuard";

export { FILE_LIMITS, FileError } from "./filesGuard";
export { matchColumns } from "./filesMatch";
export { templateFile } from "./filesTemplate";

const isBlank = (v: Scalar | undefined): boolean => v === null || v === undefined || v === "";

function cell(v: unknown): Scalar {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return null;
    const iso = v.toISOString();
    return iso.endsWith("T00:00:00.000Z") ? iso.slice(0, 10) : iso;
  }
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "boolean") return v;
  const s = String(v).trim();
  return s === "" ? null : s;
}

/** A matrix whose first non-empty row holds the headings becomes rows keyed by heading. */
export function rowsFromMatrix(matrix: Scalar[][]): { columns: string[]; rows: SourceRow[] } {
  const rows = matrix.filter((r) => r.some((c) => !isBlank(c)));
  if (rows.length === 0) throw new FileError("The file has no rows.");
  if (rows.length - 1 > FILE_LIMITS.maxRows) throw new FileError(`The file has more than ${FILE_LIMITS.maxRows.toLocaleString("en-US")} rows. A second file replaces the first, so remove the rows you do not need.`);
  const [head, ...body] = rows;
  // Empty headings at the end are just formatted cells, unless something is under them.
  let width = head.length;
  while (width > 0 && isBlank(head[width - 1]) && !body.some((r) => !isBlank(r[width - 1]))) width--;
  if (width === 0) throw new FileError("The first row has no headings.");
  if (width > FILE_LIMITS.maxColumns) throw new FileError(`The file has more than ${FILE_LIMITS.maxColumns} columns.`);
  const columns: string[] = [];
  const seen = new Map<string, number>();
  for (let i = 0; i < width; i++) {
    const h = isBlank(head[i]) ? "" : String(head[i]).trim();
    if (h === "") throw new FileError(`Column ${i + 1} has no heading. Give every column a heading in the first row, or remove the column.`);
    const key = h.toLowerCase();
    const first = seen.get(key);
    if (first !== undefined) throw new FileError(`The heading "${h}" is used twice (columns ${first + 1} and ${i + 1}). Every column needs its own heading.`);
    seen.set(key, i);
    columns.push(h);
  }
  const out: SourceRow[] = body.map((r, n) => {
    for (let i = width; i < r.length; i++) {
      if (!isBlank(r[i])) throw new FileError(`Row ${n + 2} has a value in column ${i + 1}, which has no heading.`);
    }
    const row: SourceRow = {};
    columns.forEach((c, i) => { row[c] = r[i] === undefined ? null : r[i]; });
    return row;
  });
  return { columns, rows: out };
}

async function xlsxMatrix(bytes: Uint8Array): Promise<Scalar[][]> {
  guardXlsx(bytes);
  let sheets: { sheet: string; data: unknown[][] }[];
  try {
    sheets = (await readXlsxFile(safeXlsx(bytes, "dense"))) as unknown as { sheet: string; data: unknown[][] }[];
  } catch (e) {
    if (e instanceof OfficeFileError) throw new FileError(e.message);
    throw new FileError("The Excel file could not be read. It may be damaged, protected with a password, or not an .xlsx file. Old .xls files: save them as .xlsx first.");
  }
  const sheet = sheets.find((s) => s.data.some((r) => r.some((c) => !isBlank(cell(c))))) ?? sheets[0];
  if (!sheet) throw new FileError("The Excel file has no sheets.");
  return sheet.data.map((r) => r.map(cell));
}

function csvMatrix(bytes: Uint8Array): { matrix: Scalar[][]; delimiter: string } {
  const text = decodeText(bytes);
  const { delimiter, skip } = detectDelimiter(text);
  return { matrix: parseCsvText(text, delimiter, skip).map((r) => r.map((c) => cell(c))), delimiter };
}

const isZip = (b: Uint8Array) => b.length > 3 && b[0] === 0x50 && b[1] === 0x4b;
const isOle = (b: Uint8Array) => b.length > 7 && b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0;

/** The first sheet with data of an .xlsx file, or a .csv file (comma, semicolon or tab separated). Headings must be filled and different. */
export async function parseFile(bytes: Uint8Array, name: string): Promise<{ columns: string[]; rows: SourceRow[]; delimiter?: string }> {
  checkSize(bytes);
  const lower = name.toLowerCase();
  if (isOle(bytes)) throw new FileError("That is an old Excel file (.xls) or a protected one. Open it in Excel and save it as .xlsx or .csv.");
  if (lower.endsWith(".xlsx") || lower.endsWith(".xlsm") || (isZip(bytes) && !/\.(csv|txt|tsv)$/.test(lower))) {
    if (!isZip(bytes)) throw new FileError("That is not a real .xlsx file. Open it in Excel and save it again.");
    return rowsFromMatrix(await xlsxMatrix(bytes));
  }
  if (/\.(csv|txt|tsv)$/.test(lower)) {
    const { matrix, delimiter } = csvMatrix(bytes);
    return { ...rowsFromMatrix(matrix), delimiter };
  }
  throw new FileError("Upload an Excel file (.xlsx) or a CSV file (.csv).");
}
