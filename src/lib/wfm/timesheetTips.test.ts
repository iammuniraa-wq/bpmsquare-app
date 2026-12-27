import { describe, expect, it } from "vitest";
import { tipTextProblems } from "@/lib/infoTip";
import { extraShortTip, TIMESHEET_TIPS } from "./timesheetTips";

describe("Timesheets explanations fit behind an i", () => {
  it.each([0, 5, 15, 120])("extra / short with a %i minute minimum", (min) => {
    expect(tipTextProblems(extraShortTip(min))).toEqual([]);
  });
  it.each(Object.entries(TIMESHEET_TIPS))("%s", (_k, text) => {
    expect(tipTextProblems(text)).toEqual([]);
  });
});
