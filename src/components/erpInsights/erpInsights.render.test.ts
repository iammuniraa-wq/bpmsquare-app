import { describe, expect, it, vi } from "vitest";
import { createElement as create, type ReactElement } from "react";
import { renderToString } from "react-dom/server";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/",
}));
vi.mock("next/link", () => ({
  default: ({ children, ...rest }: { href: string; children: unknown }) => create("a", rest, children as never),
}));

import { eiBlockSpec } from "./EiBlocks";
import { buildEiData, type BuildInput } from "@/lib/erpInsights/build";
import { DEFAULT_FINISHED_STATUSES } from "@/lib/erpInsights/pure";
import type { ErpInsightsAnalytics } from "@/lib/erpInsights/types";

const createElement = create as unknown as (c: unknown, p: object | null, ...kids: unknown[]) => ReactElement;
const html = (el: ReactElement) => renderToString(el).replace(/<!-- -->/g, "");
const NOW = new Date("2026-12-07T10:00:00Z");
const ok = { linked: true, last_ok_at: "2026-12-07T02:00:00Z", last_status: "ok" as const, row_count: 5, updated_at: "2026-12-07T02:00:00Z" };
const P1 = { id: "p1", ref: "PRJ-1", name: "Tower A", erp_id: "P26/29", customer: "Samsung" };
const ord = (ref: string, over: Record<string, unknown> = {}) => ({ project_id: "p1", order_ref: ref, item_ref: "I1", status: "Scheduled", due_date: "2026-12-20", ...over }) as BuildInput["orders"][number];

const data = (over: Partial<BuildInput> = {}, isAdmin = true): ErpInsightsAnalytics =>
  buildEiData({ orders: [], reqs: [], projects: [P1], states: [ok], finished: DEFAULT_FINISHED_STATUSES, now: NOW, sample: false, isAdmin, truncated: false, ...over });
const body = (id: string, d: ErpInsightsAnalytics) => html(createElement("div", null, eiBlockSpec(id as never, d)!.body as never));

describe("D365 insights blocks 1 to 3", () => {
  it("draws nothing for a person who may not see them, and nothing for another block id", () => {
    for (const id of ["ei_status", "ei_late", "ei_progress"]) expect(eiBlockSpec(id as never, null), id).toBeNull();
    expect(eiBlockSpec("accounts" as never, data())).toBeNull();
  });

  it("says Not connected with one next step before any read, never a zero; a non-admin gets words, not a link", () => {
    const d = data({ states: [] });
    for (const id of ["ei_status", "ei_late", "ei_progress"]) {
      const out = body(id, d);
      expect(out, id).toContain("Not connected");
      expect(out, id).toContain("Connect the D365 read-back");
      expect(out, id).not.toMatch(/>0</);
    }
    expect(body("ei_status", data({ states: [] }, false))).toContain("Needs the D365 read-back");
  });

  it("status block: the figures, a legend that says every count in words, the source chip with its time, and a table toggle", () => {
    const out = body("ei_status", data({ orders: [ord("1"), ord("2"), ord("3", { status: "Ended" })] }));
    expect(out).toContain("production orders");
    expect(out).toContain("Scheduled <b");
    expect(out).toContain("D365");
    expect(out).toContain("as of 7 Dec 02:00");
    expect(out).toContain("Show table");
    expect(out).not.toContain("Stale");
  });

  it("marks stale and failed reads in words, keeping the last good time", () => {
    expect(body("ei_status", data({ orders: [ord("1")], states: [{ ...ok, last_ok_at: "2026-12-01T02:00:00Z" }] }))).toContain("Stale, last good read");
    const failed = body("ei_status", data({ orders: [ord("1")], states: [{ ...ok, last_status: "failed" }] }));
    expect(failed).toContain("Last read failed");
    expect(failed).toContain("as of 7 Dec 02:00");
  });

  it("labels a demo workspace's data Sample", () => {
    expect(body("ei_status", data({ orders: [ord("1")], sample: true }))).toContain("Sample");
  });

  it("late block: the hero number, the five oldest with days late, a link to the project; and a calm line when none", () => {
    const out = body("ei_late", data({ orders: [ord("L1", { due_date: "2026-12-01" })] }));
    expect(out).toContain("late order");
    expect(out).toContain("6 days late");
    expect(out).toContain("PRJ-1 Tower A");
    expect(out).toContain("/contract-projects/p1");
    expect(body("ei_late", data({ orders: [ord("1")] }))).toContain("No open order is past its delivery date.");
  });

  it("progress block: per project finished / with an order / requested, with a Show all only past five", () => {
    const reqs = Array.from({ length: 3 }, (_, n) => ({ project_id: "p1", item_ref: `I${n}`, requested_date: null }));
    const out = body("ei_progress", data({ reqs, orders: [ord("1", { item_ref: "I0", status: "Ended" }), ord("2", { item_ref: "I1" })] }));
    expect(out).toContain("1 / 2 / 3");
    expect(out).not.toContain("Show all");
    const many = Array.from({ length: 7 }, (_, n) => ({ id: `q${n}`, ref: null, name: `P${n}`, erp_id: `E${n}`, customer: null }));
    const reqs7 = many.map((p) => ({ project_id: p.id, item_ref: "I", requested_date: null }));
    expect(body("ei_progress", data({ projects: many, reqs: reqs7 }))).toContain("Show all 7");
  });

  it("nothing posted: a good read that held no orders says so", () => {
    expect(body("ei_status", data({ states: [{ ...ok, row_count: 0 }] }))).toContain("Nothing read yet");
  });

  it("keeps explanations behind the i: no running hint text under the figures", () => {
    const out = body("ei_status", data({ orders: [ord("1")] }));
    expect(out).not.toContain("copy as of its last read");
  });
});

describe("D365 insights blocks 4 to 6", () => {
  const ids = ["ei_by_project", "ei_due_weeks", "ei_snapshot"];
  it("draw nothing without access, and Not connected before any read", () => {
    for (const id of ids) expect(eiBlockSpec(id as never, null), id).toBeNull();
    for (const id of ids) expect(body(id, data({ states: [] })), id).toContain("Not connected");
  });

  it("by project: open orders with the late count in words", () => {
    const out = body("ei_by_project", data({ orders: [ord("1"), ord("2", { due_date: "2026-12-01" })] }));
    expect(out).toContain("PRJ-1 Tower A");
    expect(out).toContain("2 open");
    expect(out).toContain("1 late");
  });

  it("due weeks: a row per week, with a table toggle, and a plain line when nothing falls due", () => {
    const out = body("ei_due_weeks", data({ orders: [ord("1", { due_date: "2026-12-10" })] }));
    expect(out).toContain("Week of 7 Dec");
    expect(out).toContain("Show table");
    expect(body("ei_due_weeks", data({ orders: [ord("1", { due_date: "2027-06-01" })] }))).toContain("Nothing falls due");
  });

  it("snapshot: customer, contract id, counts, share finished and the trend in words", () => {
    const out = body("ei_snapshot", data({ orders: [ord("1"), ord("2", { status: "Ended" })], previousOpen: new Map([["p1", 4]]) }));
    expect(out).toContain("Samsung");
    expect(out).toContain("P26/29");
    expect(out).toContain("50 % finished");
    expect(out).toContain("-3 vs last week");
  });
});
