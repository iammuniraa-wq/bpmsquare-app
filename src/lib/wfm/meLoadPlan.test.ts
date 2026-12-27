import { describe, expect, it } from "vitest";
import { plannedLoads, refreshLoads, type MeLoaded } from "./meLoadPlan";

const none: MeLoaded = { tsMonth: null, corrections: false, requestLists: false, holidays: false };

describe("My Details load plan", () => {
  it("each tab asks only for what it shows", () => {
    expect(plannedLoads("profile", "2026-12", none)).toEqual([]);
    expect(plannedLoads("time", "2026-12", none)).toEqual(["timesheet", "corrections"]);
    expect(plannedLoads("calendar", "2026-12", none)).toEqual(["holidays"]);
    expect(plannedLoads("requests", "2026-12", none)).toEqual(["timesheet", "corrections", "requestLists", "holidays"]);
  });

  it("a tab opened again fetches nothing", () => {
    const after: MeLoaded = { tsMonth: "2026-12", corrections: true, requestLists: true, holidays: true };
    for (const tab of ["time", "timeline", "requests", "calendar", "profile"] as const) {
      expect(plannedLoads(tab, "2026-12", after)).toEqual([]);
    }
  });

  it("a month change reloads the timesheet and nothing else", () => {
    const after: MeLoaded = { tsMonth: "2026-12", corrections: true, requestLists: false, holidays: false };
    expect(plannedLoads("time", "2026-11", after)).toEqual(["timesheet"]);
  });

  it("a refresh after a change covers only what is on screen", () => {
    expect(refreshLoads(none)).toEqual([]);
    expect(refreshLoads({ tsMonth: "2026-12", corrections: true, requestLists: false, holidays: true })).toEqual(["timesheet", "corrections", "holidays"]);
  });
});
