import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import sharp from "sharp";
import { buildTimesheetWorkbook } from "./timesheetWorkbook";
import { dumpWorkbook, GOLDEN_INPUT, GOLDEN_PEOPLE } from "./__fixtures__/timesheetFixture";

// The monthly timesheet workbook, cell by cell, frozen before its maths moved into timesheetModel.ts (2026-12-27) so
// the screen and the Excel file could share one source. If this fails, the file a client receives has changed.

describe("timesheet workbook output", () => {
  it("is unchanged, cell by cell", async () => {
    const wb = new ExcelJS.Workbook();
    buildTimesheetWorkbook(wb, { ...GOLDEN_INPUT, summaries: GOLDEN_PEOPLE });
    await expect(JSON.stringify(dumpWorkbook(wb), null, 1)).toMatchFileSnapshot("./__fixtures__/timesheetWorkbook.golden.json");
  });

  // Owner decision 2026-12-27: a profile photo at the top of each employee sheet. Data cells, merges, widths and views
  // must stay exactly the golden file; only an image is added, and a person without a photo still gets their sheet.
  it("with photos: the same cells, plus one image on each sheet whose person has a photo", async () => {
    const png = await sharp({ create: { width: 96, height: 96, channels: 3, background: "#4477aa" } }).png().toBuffer();
    const withPhoto = GOLDEN_PEOPLE[0].employee_id;
    const wb = new ExcelJS.Workbook();
    buildTimesheetWorkbook(wb, { ...GOLDEN_INPUT, summaries: GOLDEN_PEOPLE }, new Map([[withPhoto, png]]));
    await expect(JSON.stringify(dumpWorkbook(wb), null, 1)).toMatchFileSnapshot("./__fixtures__/timesheetWorkbook.golden.json");

    // Through a real file and back: the image survives and the cells still match.
    const back = new ExcelJS.Workbook();
    await back.xlsx.load(await wb.xlsx.writeBuffer() as never);
    expect(dumpWorkbook(back).map((s) => s.cells)).toEqual(dumpWorkbook(wb).map((s) => s.cells));
    const images = back.worksheets.map((ws) => ws.getImages().length);
    expect(images.reduce((a, b) => a + b, 0)).toBe(1);
    expect(images[0]).toBe(0); // the Summary sheet carries none
    expect(back.worksheets.length).toBe(GOLDEN_PEOPLE.length + 1);
  });

  it("a missing photo still produces that person's sheet, with no image", () => {
    const wb = new ExcelJS.Workbook();
    buildTimesheetWorkbook(wb, { ...GOLDEN_INPUT, summaries: GOLDEN_PEOPLE }, new Map());
    expect(wb.worksheets.length).toBe(GOLDEN_PEOPLE.length + 1);
    expect(wb.worksheets.every((ws) => ws.getImages().length === 0)).toBe(true);
  });
});
