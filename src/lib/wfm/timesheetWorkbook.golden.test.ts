import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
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
});
