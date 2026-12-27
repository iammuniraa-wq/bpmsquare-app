import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { buildTimesheetWorkbook } from "./timesheetWorkbook";
import { listRowCells, sortTimesheetPeople, timesheetListRow, timesheetPersonView } from "./timesheetModel";
import { GOLDEN_INPUT, GOLDEN_PEOPLE } from "./__fixtures__/timesheetFixture";

async function builtWorkbook() {
  const wb = new ExcelJS.Workbook();
  buildTimesheetWorkbook(wb, { ...GOLDEN_INPUT, summaries: GOLDEN_PEOPLE });
  const reread = new ExcelJS.Workbook();
  await reread.xlsx.load(await wb.xlsx.writeBuffer());
  return reread;
}

describe("timesheet model: the screen prints what the Excel file prints", () => {
  it("each person's view equals their sheet, cell by cell", async () => {
    const wb = await builtWorkbook();
    const sheets = wb.worksheets.slice(1);
    const people = sortTimesheetPeople(GOLDEN_PEOPLE, GOLDEN_INPUT.config);
    expect(sheets).toHaveLength(people.length);
    people.forEach((person, i) => {
      const view = timesheetPersonView(person, GOLDEN_INPUT);
      const ws = sheets[i];
      const v = (r: number, c: number) => ws.getRow(r).getCell(c).value ?? "";
      expect(v(1, 2)).toBe(view.full_name);
      expect(v(2, 2)).toBe(view.code_line);
      expect(v(2, 4)).toBe(view.counts_line);
      const totalCol = 3 + view.pairs * 3 + 1;
      view.days.forEach((d, n) => {
        const r = 4 + n;
        expect([v(r, 1), v(r, 2), v(r, 3)]).toEqual([d.day_label, d.weekday, d.remark]);
        for (let p = 0; p < view.pairs; p++) {
          const s = d.stretches[p];
          expect([v(r, 4 + p * 3), v(r, 5 + p * 3), v(r, 6 + p * 3)]).toEqual(s ? [s.in, s.out, s.time] : ["", "", ""]);
        }
        expect([v(r, totalCol), v(r, totalCol + 1)]).toEqual([d.worked, d.diff_text]);
      });
      const foot = 4 + view.days.length;
      expect([v(foot, totalCol + 1), v(foot + 1, totalCol + 1), v(foot + 2, totalCol + 1), v(foot + 3, totalCol + 1)])
        .toEqual([view.totals.worked, view.totals.extra, view.totals.short, view.totals.net]);
    });
  });

  it("the list rows and their order equal the Summary sheet", async () => {
    const wb = await builtWorkbook();
    const summary = wb.getWorksheet("Summary")!;
    const rows = sortTimesheetPeople(GOLDEN_PEOPLE, GOLDEN_INPUT.config).map((p) => timesheetListRow(p, GOLDEN_INPUT));
    rows.forEach((r, i) => {
      const cells = listRowCells(r).map((_, c) => summary.getRow(4 + i).getCell(c + 1).value ?? "");
      expect(cells).toEqual(listRowCells(r));
    });
    expect(rows.map((r) => r.employee_id)).toEqual(["e1", "e3", "e2"]);
  });

  it("clock times are in the workspace timezone", () => {
    const view = timesheetPersonView(GOLDEN_PEOPLE[0], GOLDEN_INPUT);
    expect(view.days[1].stretches[0].in).toBe("08:35");
  });
});
