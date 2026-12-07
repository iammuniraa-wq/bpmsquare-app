import { describe, expect, it } from "vitest";
import { tickedShort, uniqueNotes, actionSummary, confidenceBars, filterCounts, filterLines, lineGroup, ROWS_SHOWN, stepState, visibleRows } from "./reviewSteps";

const L = (status: "mapped" | "code_needed" | "mix_needed" | "qty_needed") => ({ status });
const none = { checked: false, blocked: false, sent: false, locked: false, waiting: false, approved: false };

describe("line filters", () => {
  const lines = [L("mapped"), L("mapped"), L("code_needed"), L("mix_needed"), L("qty_needed")];
  it("groups a missing mix code with a missing item code", () => {
    expect(lineGroup(L("mix_needed"))).toBe("code");
    expect(lineGroup(L("qty_needed"))).toBe("qty");
  });
  it("counts every group and the total", () => {
    expect(filterCounts(lines)).toEqual({ all: 5, ready: 2, code: 2, qty: 1 });
  });
  it("filters by group and keeps the order", () => {
    expect(filterLines(lines, "all")).toHaveLength(5);
    expect(filterLines(lines, "code").map((l) => l.status)).toEqual(["code_needed", "mix_needed"]);
  });
});

describe("confidence bars", () => {
  it("fills one, two or three", () => {
    expect([confidenceBars("low"), confidenceBars("medium"), confidenceBars("high")]).toEqual([1, 2, 3]);
  });
});

describe("step state", () => {
  it("starts on review", () => expect(stepState(none)).toMatchObject({ current: 1, final: "none", steps: ["current", "todo", "todo"] }));
  it("stays on the check while it has a blocker", () => expect(stepState({ ...none, checked: true, blocked: true })).toMatchObject({ current: 2, steps: ["done", "current", "todo"] }));
  it("moves to creating after a clean check", () => expect(stepState({ ...none, checked: true })).toMatchObject({ current: 3, steps: ["done", "done", "current"] }));
  it("finishes all three once sent and reports the approval", () => {
    expect(stepState({ ...none, sent: true, waiting: true })).toEqual({ steps: ["done", "done", "done"], current: null, final: "waiting" });
    expect(stepState({ ...none, sent: true, approved: true }).final).toBe("approved");
    expect(stepState({ ...none, sent: true, locked: true, approved: true }).final).toBe("locked");
  });
});

describe("action summary", () => {
  it("says what will happen and what is left out", () => {
    expect(actionSummary({ ticked: 7, total: 15, item: "IPL-1001", company: "PCBS" })).toEqual({ text: "7 lines ticked \u00b7 item IPL-1001 with one BOM \u00b7 company PCBS", leftOut: "8 lines are left out. You can send them later." });
  });
  it("is quiet when nothing is left out and omits an unknown company", () => {
    expect(actionSummary({ ticked: 1, total: 1, item: "A", company: null })).toEqual({ text: "1 line ticked \u00b7 item A with one BOM", leftOut: null });
  });
});

describe("rows shown", () => {
  const rows = Array.from({ length: 15 }, (_, i) => i);
  it("shows a few rows then all", () => {
    expect(visibleRows(rows, false)).toHaveLength(ROWS_SHOWN);
    expect(visibleRows(rows, true)).toHaveLength(15);
  });
  it("does not hide a single row behind Show all", () => expect(visibleRows(rows.slice(0, ROWS_SHOWN + 1), false)).toHaveLength(ROWS_SHOWN + 1));
});

describe("phone summary and notes", () => {
  it("says ticked of total", () => expect(tickedShort(0, 9)).toBe("0 of 9 ticked"));
  it("drops a note a check already says, and repeats", () => {
    expect(uniqueNotes(["A  b", "C", "C"], [{ detail: "a b" }])).toEqual(["C"]);
  });
});
