import { describe, expect, it } from "vitest";
import { bidShowsTab, filesChecked, readiness, scheduleSummary, submissionCheck, suggestKind, suggestOwner } from "./rules";
import type { BidFile, BidSetup, Requirement, ScheduleActivity } from "./types";

const setup = (over: Partial<BidSetup> = {}): BidSetup => ({
  opportunity_id: "o", ask: "both", size: "complex", pass_mark: 70, supervision_people: 8, ai_reading: false, ai_allowed_by: null, ai_allowed_at: null,
  files_checked_by: null, files_checked_at: null, override_reason: null, override_by: null, override_at: null, technical_result: "pending", technical_result_at: null, ...over,
});
const req = (title: string, points: number, mandatory: boolean, status: Requirement["status"], due: string | null = null): Requirement => ({
  id: title, opportunity_id: "o", title, points, mandatory, department: null, owner_user_id: null, due_date: due, status, answer_note: null,
  source_file_id: null, source_ref: null, source_page: null, sort_order: 0, created_at: "", updated_at: "",
});
const file = (over: Partial<BidFile> = {}): BidFile => ({
  id: "f", opportunity_id: "o", kind: "answer", requirement_id: null, name: "a.pdf", doc_type: null, addendum_no: null, mime: null, size_bytes: 1, pages: null,
  state: "not_read", state_note: null, summary: null, ask_hint: null, created_at: "2026-12-01T00:00:00Z", ...over,
});

describe("tabs by kind of bid", () => {
  it("leaves a tender nobody has chosen for exactly as it was", () => {
    for (const t of ["overview", "boq", "costing", "bid", "interactions", "room", "competitors"]) expect(bidShowsTab(t, null), t).toBe(true);
    expect(bidShowsTab("breakdown", null)).toBe(false);
    expect(bidShowsTab("technical", null)).toBe(false);
  });
  it("shows what each choice needs", () => {
    const tabs = ["overview", "breakdown", "boq", "costing", "technical", "bid", "interactions", "room", "competitors"];
    const shown = (ask: BidSetup["ask"], size: BidSetup["size"]) => tabs.filter((t) => bidShowsTab(t, { ask, size }));
    expect(shown("technical", "simple")).toEqual(["overview", "technical", "bid", "interactions"]);
    expect(shown("commercial", "simple")).toEqual(["overview", "boq", "costing", "bid", "interactions"]);
    expect(shown("both", "complex")).toEqual(tabs);
  });
});

describe("readiness", () => {
  it("counts points, mandatory and late", () => {
    const r = readiness([req("a", 14, true, "ready"), req("b", 20, true, "doing"), req("c", 7, false, "doing", "2026-12-02"), req("d", 6, false, "todo")], "2026-12-03");
    expect(r).toMatchObject({ total: 4, ready: 1, late: 1, points_total: 47, points_ready: 14, points_doing: 20, points_late: 7, mandatory_total: 2, mandatory_open: 1 });
  });
});

describe("submission", () => {
  it("does not touch a commercial tender", () => {
    expect(submissionCheck({ setup: null, requirements: [], files: [], actions: [] }).applies).toBe(false);
    expect(submissionCheck({ setup: setup({ ask: "commercial" }), requirements: [], files: [], actions: [] }).blocked).toBe(false);
  });
  it("blocks on an open mandatory item and unchecked files, and an override needs a reason", () => {
    const input = { requirements: [req("Method", 20, true, "doing")], files: [file()], actions: [] };
    const c = submissionCheck({ setup: setup(), ...input });
    expect(c.blockers.map((b) => b.code)).toEqual(["mandatory_open", "files_unchecked"]);
    expect(c.blocked).toBe(true);
    const o = submissionCheck({ setup: setup({ override_reason: "Client agreed in writing" }), ...input });
    expect(o.blocked).toBe(false);
    expect(o.overridden).toBe(true);
  });
  it("blocks an empty requirement list", () => {
    expect(submissionCheck({ setup: setup(), requirements: [], files: [], actions: [] }).blockers[0].code).toBe("no_requirements");
  });
  it("asks for a new price check when a file arrives after the last one", () => {
    const checked = setup({ files_checked_at: "2026-12-02T00:00:00Z" });
    expect(filesChecked(checked, [file()])).toBe(true);
    expect(filesChecked(checked, [file({ created_at: "2026-12-03T00:00:00Z" })])).toBe(false);
    expect(filesChecked(setup(), [file({ kind: "client" })])).toBe(true);
  });
});

describe("schedule", () => {
  const a = (start_week: number, weeks: number, people: number, man_hours: number, source: ScheduleActivity["source"]): ScheduleActivity => ({ id: `${start_week}`, opportunity_id: "o", name: "x", start_week, weeks, people, man_hours, equipment: null, source, sort_order: 0 });
  it("builds the manpower histogram and the peak", () => {
    const s = scheduleSummary([a(1, 6, 12, 3400, "costing"), a(5, 17, 22, 18000, "planner"), a(18, 8, 5, 1900, "planner"), a(24, 4, 2, 380, "costing")], 8);
    expect(s.weeks).toBe(27);
    expect(s.peak).toBe(42);
    expect(s.peak_weeks).toEqual([5, 6]);
    expect(s.man_hours).toBe(23680);
    expect(s.costing_share).toBe(16);
  });
  it("is empty without activities", () => {
    expect(scheduleSummary([], 8)).toMatchObject({ weeks: 0, peak: 0, peak_weeks: [], man_hours: 0, costing_share: 0 });
  });
});

describe("suggestions", () => {
  const p = (user_id: string, department: string, on_team: boolean) => ({ user_id, name: user_id, department, on_team });
  it("proposes an owner only when there is one clear person", () => {
    expect(suggestOwner("Planning", [p("a", "planning", false)])).toBe("a");
    expect(suggestOwner("Planning", [p("a", "Planning", false), p("b", "Planning", true)])).toBe("b");
    expect(suggestOwner("Planning", [p("a", "Planning", false), p("b", "Planning", false)])).toBeNull();
    expect(suggestOwner(null, [p("a", "Planning", true)])).toBeNull();
  });
  it("suggests nothing without documents", () => {
    expect(suggestKind([], [], [])).toEqual({ ask: null, ask_file: null, size: null, reason: null });
    expect(suggestKind([file({ kind: "client", ask_hint: "both", name: "ITB.pdf" })], [], [])).toMatchObject({ ask: "both", ask_file: "ITB.pdf", size: "simple" });
  });
});
