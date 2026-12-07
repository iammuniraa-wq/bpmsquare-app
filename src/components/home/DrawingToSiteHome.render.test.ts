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

import DrawingToSiteHome from "./DrawingToSiteHome";
import type { DtsData, DtsProject } from "@/lib/home/dts";

const createElement = create as unknown as (c: unknown, p: object | null, ...kids: unknown[]) => ReactElement;
const html = (d: DtsData) => renderToString(createElement(DrawingToSiteHome, { d })).replace(/<!-- -->/g, "");

const P1: DtsProject = { id: "p1", ref: "CPR-0102", name: "Villas", erpId: "P26/29", customer: "BCC", orders: 3834, open: 320, late: 247, endedShare: 0.92, requirements: 900 };
const P2: DtsProject = { id: "p2", ref: "CPR-0065", name: "Satorp", erpId: "P23/03", customer: null, orders: 100, open: 10, late: 2, endedShare: 0.9, requirements: 50 };

const base = (over: Partial<DtsData> = {}): DtsData => ({
  today: "2026-12-07", projectCount: 36, project: null, projects: [P1, P2], state: "live", asOf: "2026-12-07T14:05:00Z", sample: false, truncated: false,
  engineering: { addedThisWeek: 6, inReview: 14, oldestReviewDays: 6, next: { id: "d1", label: "V2C-IPL-1001 · wall" }, notSent: 11, bomWaiting: 5, sent: 16 },
  requirements: { lines: 100000, loading: true, readProjects: 12, linkedProjects: 36 },
  orders: { total: 24467, open: 358, late: 283, ended: 24109, statuses: [{ status: "Created", label: "Created", count: 73, finished: false }, { status: "Ended", label: "Ended", count: 24109, finished: true }] },
  late: { count: 283, ofOpen: 358, oldest: { orderRef: "123132", projectId: "p2", projectLabel: "x", item: "P23/03-BC", due: "2024-07-30", daysLate: 900, status: "Started" }, byProject: [{ id: "p1", label: "CPR-0102", late: 247 }], others: 36 },
  dueWeeks: [{ start: "2026-12-07", orders: 42 }, { start: "2026-12-14", orders: 61 }, { start: "2026-12-21", orders: 38 }, { start: "2026-12-28", orders: 17 }, { start: "2027-01-04", orders: 0 }, { start: "2027-01-11", orders: 0 }, { start: "2027-01-18", orders: 0 }, { start: "2027-01-25", orders: 0 }],
  siteReceiptsThisWeek: 12,
  preAward: { enquiries: 4, tenders: { count: 2, value: 371008, currency: "SAR" }, customerPos: { count: 1, dealId: "deal1" } },
  ask: true, canSite: true, canDrawings: true, canProjects: true, canPipeline: true, canInbox: true, canProduction: true, isAdmin: true, ...over,
});

describe("drawing-to-site home", () => {
  it("opens BPMSquare figures on real routes and leaves D365 figures without a link", () => {
    const out = html(base());
    expect(out).toContain('href="/drawings?view=week"');
    expect(out).toContain('href="/drawings?view=waiting"');
    expect(out).toContain('href="/drawings?view=not_sent"');
    expect(out).toContain('href="/drawings/d1?tab=extraction"');
    expect(out).toContain('href="/contract-projects"');
    expect(out).toContain('href="/production-orders?project=p1&amp;tab=list"');
    expect(out).toContain('href="/site-receipts"');
    expect(out).toContain('href="/inbox?status=new"');
    expect(out).toContain('href="/pipeline/deal1"');
    // Every step opens its list: the order and finished steps open Visualize production orders.
    expect(out).toContain('href="/production-orders?late=1&amp;tab=list"');
    expect(out).toContain('href="/production-orders?stage=6&amp;tab=list"');
  });

  it("the order steps are plain blocks for someone who may not open production orders", () => {
    const out = html(base({ canProduction: false }));
    for (const g of ["home.step.orders", "home.step.finished"]) {
      const at = out.indexOf(`data-guide="${g}"`);
      expect(at, g).toBeGreaterThan(-1);
      expect(out.slice(Math.max(0, at - 160), at)).not.toMatch(/<a [^>]*$/);
    }
  });

  it("never fakes: partial requirements read as loading, Table/Bay as not read, no drawing-to-production days", () => {
    const out = html(base());
    expect(out).toContain("100,000+");
    expect(out).toContain("12 of 36 projects read");
    expect(out).toContain("item requirements loading");
    expect(out).toContain("Table / Bay: not read from D365 yet");
    expect(out).not.toMatch(/15 days/);
    expect(out).not.toMatch(/SAR 0|Pin to dashboard/);
  });

  it("filters to one project: chip with clear, project links carry the filter, the list is not narrowed to a stale id", () => {
    const out = html(base({ project: P1 }));
    expect(out).toContain('aria-label="Remove project filter P26/29"');
    expect(out).toContain('href="/"');
    expect(out).toContain('href="/drawings?view=waiting&amp;project=p1"');
    expect(out).toContain("Ask about this");
  });

  it("hides what the person's modules or permissions leave out, and the Ask block without ai_reports", () => {
    const out = html(base({ engineering: null, siteReceiptsThisWeek: null, canSite: false, ask: false, preAward: { enquiries: null, tenders: null, customerPos: null } }));
    expect(out).not.toContain("Engineering queue");
    expect(out).not.toContain("Site receipt");
    expect(out).not.toContain("Ask your data");
    expect(out).not.toContain("Before award");
  });

  it("says when D365 is not connected instead of drawing zeros", () => {
    const out = html(base({ state: "not_connected", orders: null, late: null, dueWeeks: null, requirements: null, asOf: null }));
    expect(out).toContain("D365 not connected");
    expect(out).toContain("appear once the read-back is connected");
    expect(out).not.toContain("home.card.late");
  });

  it("keeps the classic dashboard one link away and uses no colour literal in markup", () => {
    const out = html(base());
    expect(out).toContain("/?home=classic");
    expect(out).not.toMatch(/#[0-9a-fA-F]{6}/);
  });
});
