import ExcelJS from "exceljs";
import { uniqueSheetName } from "./reportRules";
import { listRowCells, sortTimesheetPeople, timesheetPersonView, type TimesheetInput, type TimesheetPersonView } from "./timesheetModel";

// The monthly timesheet a client keeps per person: one sheet each, with every in/out stretch, the day's total and
// the extra or short time against standard hours, plus a first sheet listing everyone's totals.
//
// Drawing only. Every figure and printed string comes from timesheetModel.ts, which the on-screen Timesheets view
// uses too.

export { hoursText, signedText, timesheetDay, timesheetTotals } from "./timesheetModel";
export type { TimesheetDay, TimesheetInput, TimesheetTotals } from "./timesheetModel";

const fill = (argb: string): ExcelJS.Fill => ({ type: "pattern", pattern: "solid", fgColor: { argb } });
const HEAD = fill("FF8EA9DB");
const LIGHT = fill("FFBDD7EE");
const PEACH = fill("FFF8CBAD");
const OFF = fill("FF00B050");
const ALERT = fill("FFFF0000");
const CHECK = fill("FFFFD966");
const EXTRA_COLOR = "FF00803C";
const SHORT_COLOR = "FFC00000";
const thin: Partial<ExcelJS.Border> = { style: "thin" };

function put(sheet: ExcelJS.Worksheet, row: number, col: number, value: ExcelJS.CellValue, style: { fill?: ExcelJS.Fill; bold?: boolean; color?: string } = {}) {
  const cell = sheet.getCell(row, col);
  cell.value = value;
  cell.border = { top: thin, left: thin, bottom: thin, right: thin };
  cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
  cell.font = { size: 10, bold: style.bold, color: style.color ? { argb: style.color } : undefined };
  if (style.fill) cell.fill = style.fill;
}

function writeEmployee(sheet: ExcelJS.Worksheet, view: TimesheetPersonView, input: TimesheetInput, photoId?: number) {
  const pairs = view.pairs;
  const totalCol = 3 + pairs * 3 + 1;
  const lastCol = totalCol + 1;

  sheet.columns = [
    { width: 11 }, { width: 11 }, { width: 22 },
    ...Array.from({ length: pairs }, () => [{ width: 8 }, { width: 9 }, { width: 7 }]).flat(),
    { width: 11 }, { width: 13 },
  ];
  sheet.pageSetup = { orientation: "landscape", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 };

  put(sheet, 1, 1, "Name", { fill: LIGHT, bold: true });
  put(sheet, 1, 2, view.full_name, { fill: LIGHT, bold: true });
  sheet.mergeCells(1, 2, 1, 3);
  put(sheet, 2, 1, "Code", { fill: LIGHT, bold: true });
  put(sheet, 2, 2, view.code_line, { fill: LIGHT });
  sheet.mergeCells(2, 2, 2, 3);
  put(sheet, 1, 4, input.label, { bold: true });
  sheet.mergeCells(1, 4, 1, lastCol);
  put(sheet, 2, 4, view.counts_line);
  sheet.mergeCells(2, 4, 2, lastCol);
  // The profile photo floats over the right end of the two header rows (owner decision 2026-12-27). An image, never
  // a cell value: every value and merge stays as it was.
  if (photoId !== undefined) sheet.addImage(photoId, { tl: { col: lastCol - 0.7, row: 0.08 }, ext: { width: 36, height: 36 }, editAs: "oneCell" });

  const headers = ["Date", "Day", "Project", ...Array.from({ length: pairs }, () => ["Check In", "Check Out", "Time"]).flat(), "Total Working Hours", "Extra / Short"];
  headers.forEach((h, i) => put(sheet, 3, i + 1, h, { fill: HEAD, bold: true }));
  sheet.getRow(3).height = 30;
  sheet.views = [{ state: "frozen", ySplit: 3 }];

  let row = 4;
  for (const d of view.days) {
    const off = d.status === "off" || d.status === "holiday";
    const base = off ? OFF : LIGHT;
    const sum = off ? OFF : PEACH;
    const flag = d.status === "absent" || d.status === "leave" ? ALERT : d.status === "missing" ? CHECK : base;
    put(sheet, row, 1, d.day_label, { fill: base });
    put(sheet, row, 2, d.weekday, { fill: base });
    put(sheet, row, 3, d.remark, { fill: flag });
    for (let p = 0; p < pairs; p++) {
      const s = d.stretches[p];
      put(sheet, row, 4 + p * 3, s ? s.in : "", { fill: base });
      put(sheet, row, 5 + p * 3, s ? s.out : "", { fill: base });
      put(sheet, row, 6 + p * 3, s ? s.time : "", { fill: sum });
    }
    put(sheet, row, totalCol, d.worked, { fill: sum });
    put(sheet, row, lastCol, d.diff_text, { color: d.diff > 0 ? EXTRA_COLOR : SHORT_COLOR });
    row++;
  }

  const total = (label: string, value: string, style: { fill?: ExcelJS.Fill; color?: string } = {}) => {
    put(sheet, row, totalCol - 2, label, { fill: style.fill ?? LIGHT, bold: true });
    sheet.mergeCells(row, totalCol - 2, row, totalCol);
    put(sheet, row, lastCol, value, { bold: true, color: style.color });
    row++;
  };
  total("Total Worked Hours", view.totals.worked);
  total("Total Extra Hours", view.totals.extra, { color: EXTRA_COLOR });
  total("Total Short Hours", view.totals.short, { color: SHORT_COLOR });
  total("Net", view.totals.net, { color: view.totals.net_minutes < 0 ? SHORT_COLOR : EXTRA_COLOR });
}

/** The note printed under the Summary sheet title, also the on-screen InfoTip beside "Extra / Short". */
export function timesheetNote(minMinutes: number): string {
  const counted = minMinutes > 0 ? ` Differences under ${minMinutes} minutes are not counted.` : "";
  return `Extra / Short is worked time against standard hours; Net is Extra minus Short.${counted} Absent days and days with a missing check-out are listed, not counted as short.`;
}

/**
 * `photos`: PNG thumbnails by employee id (timesheetPhotos in profilePhoto.ts). Anyone without one simply gets no
 * image; the cells are the same either way.
 */
export function buildTimesheetWorkbook(workbook: ExcelJS.Workbook, input: TimesheetInput, photos?: Map<string, Buffer>) {
  const people = sortTimesheetPeople(input.summaries, input.config);

  const taken = new Set<string>();
  const summary = workbook.addWorksheet(uniqueSheetName("Summary", taken));
  const columns: [string, number][] = [
    ["Code", 12], ["Name", 28], ["Type", 14], ["Site", 20], ["Days Worked", 11], ["Leave", 8], ["Absent", 8],
    ["To Check", 9], ["Worked Hours", 13], ["Extra", 11], ["Short", 11], ["Net", 11],
  ];
  summary.columns = columns.map(([, width]) => ({ width }));
  put(summary, 1, 1, `${input.tenantName}  |  Monthly timesheet  |  ${input.label}`, { bold: true });
  summary.mergeCells(1, 1, 1, columns.length);
  put(summary, 2, 1, timesheetNote(input.minMinutes));
  summary.mergeCells(2, 1, 2, columns.length);
  summary.getRow(2).height = 28;
  columns.forEach(([header], i) => put(summary, 3, i + 1, header, { fill: HEAD, bold: true }));
  summary.views = [{ state: "frozen", ySplit: 3 }];
  summary.pageSetup = { orientation: "landscape", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 };

  people.forEach((person, i) => {
    const view = timesheetPersonView(person, input);
    listRowCells(view.list_row).forEach((v, c) => put(summary, 4 + i, c + 1, v));
    const png = photos?.get(person.employee_id);
    // exceljs types its buffer as the old global Buffer; the bytes are a PNG either way.
    const photoId = png ? workbook.addImage({ buffer: png as unknown as ExcelJS.Buffer, extension: "png" }) : undefined;
    writeEmployee(workbook.addWorksheet(uniqueSheetName(person.full_name, taken)), view, input, photoId);
  });
}
