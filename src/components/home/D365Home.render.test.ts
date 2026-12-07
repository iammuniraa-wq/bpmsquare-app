import { describe, expect, it, vi } from "vitest";
import { createElement as create, type ReactElement } from "react";
import { renderToString } from "react-dom/server";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/",
}));

import D365Home from "./D365Home";
import { buildD365Page, type D365Bundle } from "@/lib/home/d365";
import { DEFAULT_FINISHED_STATUSES } from "@/lib/erpInsights/pure";

const createElement = create as unknown as (c: unknown, p: object | null, ...kids: unknown[]) => ReactElement;
const html = (b: D365Bundle) => renderToString(createElement(D365Home, { bundle: b })).replace(/<!-- -->/g, "");

const row = (project_id: string, order_ref: string, status: string, due_date: string) => ({ project_id, order_ref, item_ref: `I${order_ref}`, status, due_date });
const page = buildD365Page({
  orders: [row("a", "1", "Created", "2026-11-01"), row("a", "2", "Ended", "2026-12-01"), row("b", "3", "Released", "2026-12-20")],
  reqs: [{ project_id: "a", item_ref: "I1", requested_date: "2026-12-08" }],
  projects: [{ id: "a", ref: "CPR-1", name: "Alpha", erp_id: "P26/29", customer: "BCC" }, { id: "b", ref: "CPR-2", name: "Beta", erp_id: "P23/03", customer: null }],
  states: [{ linked: true, last_ok_at: "2026-12-09T08:00:00Z", last_status: "ok", row_count: 3 }],
  finished: DEFAULT_FINISHED_STATUSES, now: new Date("2026-12-09T10:00:00Z"), sample: false, isAdmin: false, truncated: false,
});
const bundle = (over: Partial<D365Bundle> = {}): D365Bundle => ({ ...page, initial: null, stale: false, ask: false, canProduction: true, ...over });

describe("D365 reporting home", () => {
  it("draws the four numbers and the six views", () => {
    const out = html(bundle());
    expect(out).toContain("D365 reporting");
    for (const g of ["home.kpi.open", "home.kpi.late", "home.kpi.requirements", "home.kpi.finished", "home.view.status", "home.view.late", "home.view.progress", "home.view.byproject", "home.view.due", "home.view.snapshot"]) {
      expect(out, g).toContain(`data-guide="${g}"`);
    }
    expect(out).toContain("Production orders by D365 status");
    expect(out).not.toContain("Drawing to site");
  });
  it("draws a donut, progress rows, a week line chart and snapshot rings", () => {
    const out = html(bundle());
    expect(out).toContain("Production orders by D365 status, 3 in total");
    expect(out).toContain(">orders</text>");
    expect(out).toContain("Created");
    expect(out).toContain("Orders and requirement lines due per week for 8 weeks");
    expect(out).toContain("% finished");
    expect(out).toContain("finished</span>".slice(0, 0) + "role=\"img\"");
    expect(out).not.toContain("wkBar");
  });
  it("links each card to the matching production orders list, and only for someone who may open it", () => {
    expect(html(bundle())).toContain('href="/production-orders?late=1&amp;tab=list"');
    expect(html(bundle({ canProduction: false }))).not.toContain("/production-orders");
  });
  it("cuts to a project, and shows the Stale chip and the not-read state", () => {
    const one = html(bundle({ initial: "a" }));
    expect(one).toContain("Remove project filter P26/29");
    expect(one).toContain('href="/production-orders?project=a&amp;tab=list"');
    expect(html(bundle({ stale: true }))).toContain("Stale");
    const unread = html({ ...bundle(), base: { ...page.base, asOf: null, state: "not_connected" } });
    expect(unread).toContain("Not read from D365 yet.");
  });
});
