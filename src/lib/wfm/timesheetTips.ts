// Explanations on the Timesheets view, shown behind the shared InfoTip (bpmsquarecore 6b). Held to the tip limit by
// timesheetTips.test.ts. The full sentence the workbook prints is timesheetNote (timesheetWorkbook.ts).

/** Beside "Net" / "Extra / Short". */
export function extraShortTip(minMinutes: number): string {
  const head = "Worked time against standard hours; Net is Extra minus Short.";
  return minMinutes > 0
    ? `${head} Under ${minMinutes} min is not counted; absent days and missing check-outs never count as short.`
    : `${head} Absent days and missing check-outs never count as short.`;
}

export const TIMESHEET_TIPS = {
  myTimesheet: "Your own month, the same way your team's is worked out.",
} as const;
