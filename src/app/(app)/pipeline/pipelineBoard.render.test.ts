import { describe, it, expect, vi } from "vitest";
import { createElement } from "react";
import { renderToString } from "react-dom/server";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }) }));
vi.mock("next/link", () => ({ default: (p: { href: string; className?: string; children: unknown }) => createElement("a", { href: p.href, className: p.className }, p.children as never) }));

import PipelineBoard from "./PipelineBoard";
import { DEFAULT_OPPORTUNITY_STAGES } from "@/lib/constants";

const TODAY = "2026-10-25";
const row = (id: string, over: Record<string, unknown> = {}) => ({
  id, tenant_id: "t1", ref: `OPP-${id}`, account_id: "a1", title: `Deal ${id}`, stage: "qualify", outcome: "open", expected_close: null, amount: 1000, probability: 50,
  owner_id: "u1", closed_at: null, account_name: "Acme", stage_since: "2026-10-20T00:00:00Z", ...over,
});
const render = (rows: unknown[], over: Record<string, unknown> = {}) => renderToString(createElement(PipelineBoard, {
  rows: rows as never, stages: DEFAULT_OPPORTUNITY_STAGES, members: [{ user_id: "u1", name: "Abdul N", email: null }], accounts: [{ id: "a1", name: "Acme" }],
  todayKey: TODAY, currentUserId: "u1", ...over,
})).replace(/<!-- -->/g, "");

describe("the Deals and Tenders board", () => {
  const rows = [
    row("1", { amount: 2000, probability: 50, expected_close: "2026-10-27" }), // ending in 2 days
    row("2", { amount: 1000, probability: 10, expected_close: "2026-10-20", stage_since: "2026-08-01T00:00:00Z" }), // overdue and stuck
    row("3", { amount: 1000, expected_close: "2027-03-01" }),
    row("4", { outcome: "won", stage: "won", closed_at: "2026-09-01T00:00:00Z" }),
    row("5", { outcome: "lost", stage: "lost", closed_at: "2026-09-02T00:00:00Z" }),
  ];

  it("summarises the open rows, with the soon, overdue, stuck and win-rate cells", () => {
    const out = render(rows);
    expect(out).toMatch(/Open deals<\/span><span[^>]*>3<\/span><span[^>]*>across 1 stage</);
    expect(out).toMatch(/weighted [^<]*<\/span>/);
    expect(out).toMatch(/Closing in 7 days<\/span><span[^>]*>2<\/span><span[^>]*>1 overdue</);
    expect(out).toMatch(/Stuck over 30 days<\/span><span[^>]*>1</);
    expect(out).toMatch(/Win rate, 12 months<\/span><span[^>]*>50%<\/span><span[^>]*>1 won of 2</);
    expect(out).toContain('aria-pressed="false"');
  });

  it("drops the win-rate cell when nothing closed in the last year", () => {
    expect(render([row("1")])).not.toContain("Win rate");
  });

  it("shows five cards then 'Show N more'", () => {
    const many = Array.from({ length: 8 }, (_, i) => row(String(i + 10)));
    const out = render(many);
    expect(out).toContain("Show 3 more");
    expect(out).toContain("Deal 14");
    expect(out).not.toContain("Deal 15");
  });

  it("draws the deadline tag once, a move control for phones and the empty column", () => {
    const out = render(rows);
    expect(out.match(/Close by 27 Oct/g)?.length).toBe(1);
    expect(out).toContain('data-guide="pipeline.board.move"');
    expect(out).toContain("Nothing here");
    expect(out).toContain('data-guide="pipeline.board.search"');
  });

  it("uses cardExtra instead of its own deadline, and the client wording on tenders", () => {
    const out = render(rows, { cardExtra: () => createElement("span", null, "CHIP"), closeLabel: "Bid ends", accountLabel: "Every client" });
    expect(out).toContain("CHIP");
    expect(out).not.toContain("Bid ends 27 Oct");
    expect(out).toContain("Every client");
    expect(out).toContain("Bids ending in 7 days");
  });
});
