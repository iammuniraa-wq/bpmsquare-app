import { describe, expect, it } from "vitest";
import { ageDays, askAbout, drawingsHref, homeHref, pickProject, projectInText, suggestions, weekStartIso } from "./dts";
import { buildEiData } from "@/lib/erpInsights/build";
import { DEFAULT_FINISHED_STATUSES } from "@/lib/erpInsights/pure";

const NOW = new Date("2026-12-09T10:00:00Z");
const P = [{ id: "a", ref: "CPR-0102", erpId: "P26/29" }, { id: "b", ref: "CPR-0065", erpId: "P23/03" }];

describe("drawing-to-site home rules", () => {
  it("starts this week on Monday", () => {
    expect(weekStartIso(NOW)).toBe("2026-12-07T00:00:00.000Z");
    expect(weekStartIso(new Date("2026-12-13T23:00:00Z"))).toBe("2026-12-07T00:00:00.000Z");
  });
  it("ages in whole days and never below zero", () => {
    expect(ageDays("2026-12-03T10:00:00Z", NOW)).toBe(6);
    expect(ageDays("2026-12-10T10:00:00Z", NOW)).toBe(0);
    expect(ageDays(null, NOW)).toBeNull();
  });
  it("takes a project filter only from this workspace's own list", () => {
    expect(pickProject("a", P)).toBe("a");
    expect(pickProject(["b"], P)).toBe("b");
    expect(pickProject("someone-elses", P)).toBeNull();
    expect(pickProject(undefined, P)).toBeNull();
  });
  it("builds addresses that carry the filter", () => {
    expect(homeHref(null)).toBe("/");
    expect(homeHref("a b")).toBe("/?project=a%20b");
    expect(drawingsHref("waiting", "a")).toBe("/drawings?view=waiting&project=a");
    expect(drawingsHref(null, null)).toBe("/drawings");
  });
  it("names the project an answer is about only when its ref or ERP id is there", () => {
    expect(projectInText("How far is CPR-0065 from requirement to finished?", P)).toBe("b");
    expect(projectInText("rows for p26/29 only", P)).toBe("a");
    expect(projectInText("CPR-01020 only", P)).toBeNull();
    expect(projectInText("nothing here", P)).toBeNull();
  });
  it("suggests only questions the read-back sources can answer, scoped to the project", () => {
    expect(suggestions(P[0], false)[0]).toContain("P26/29");
    expect(suggestions(null, false)[0]).toContain("open");
    expect(suggestions(P[0], true).some((q) => q.startsWith("Which projects"))).toBe(false);
    expect(askAbout("late", P[0])).toContain("for P26/29");
    expect(askAbout("late", null)).not.toContain(" for ");
  });
});

describe("D365 figures per project", () => {
  const projects = [{ id: "a", ref: "CPR-0102", name: "Villas", erp_id: "P26/29", customer: "BCC" }, { id: "b", ref: "CPR-0065", name: "Satorp", erp_id: "P23/03", customer: null }];
  const ok = { linked: true, last_ok_at: "2026-12-09T02:00:00Z", last_status: "ok" as const, row_count: 5, updated_at: "2026-12-09T02:00:00Z" };
  const o = (ref: string, project_id: string, status: string, due: string | null) => ({ project_id, order_ref: ref, item_ref: "I", status, due_date: due });
  const d = buildEiData({
    orders: [o("1", "a", "Started", "2026-07-30"), o("2", "a", "Ended", "2026-07-01"), o("3", "b", "Scheduled", "2026-12-10"), o("4", "b", "Started", null)],
    reqs: [], projects, states: [ok], finished: DEFAULT_FINISHED_STATUSES, now: NOW, sample: false, isAdmin: false, truncated: false,
  });
  it("splits status, late and due weeks per project, and the global figures still add up", () => {
    expect(d.perProject.a.late).toBe(1);
    expect(d.perProject.a.ended).toBe(1);
    expect(d.perProject.a.lateRows[0].orderRef).toBe("1");
    expect(d.perProject.b.late).toBe(0);
    expect(d.perProject.b.dueWeeks[0]).toBe(1);
    expect(d.perProject.b.open).toBe(2);
    expect(d.late.count).toBe(d.perProject.a.late + d.perProject.b.late);
    expect(d.snapshot.find((p) => p.id === "a")).toMatchObject({ ref: "CPR-0102", name: "Villas" });
  });
});

describe("viewOf (the instant project filter)", () => {
  it("lays the chosen project's view over the base, and an unknown id shows all", async () => {
    const { viewOf } = await import("./dts");
    const base = { projectCount: 2, project: null, siteReceiptsThisWeek: 5 } as unknown as Parameters<typeof viewOf>[0]["base"];
    const b = { base, views: { a: { project: { id: "a" }, siteReceiptsThisWeek: 1 } as never }, initial: null };
    expect(viewOf(b, "a")).toMatchObject({ projectCount: 2, project: { id: "a" }, siteReceiptsThisWeek: 1 });
    expect(viewOf(b, "zz")).toBe(base);
    expect(viewOf(b, null)).toBe(base);
  });
});
