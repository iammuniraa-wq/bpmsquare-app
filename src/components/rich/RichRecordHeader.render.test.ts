import { describe, expect, it } from "vitest";
import { createElement as create, type ReactElement } from "react";
import { renderToString } from "react-dom/server";
import { readFileSync } from "node:fs";
import path from "node:path";
import RichRecordHeader, { RICH_HEADER_MAX_FIELDS, clampStage } from "./RichRecordHeader";
import { RelatedRows, flowRows } from "@/components/docflow/RelatedFlowList";
import type { FlowColumnText } from "@/components/docflow/loadFlowColumns";

const createElement = create as unknown as (c: unknown, p: object | null, ...kids: unknown[]) => ReactElement;
const html = (el: ReactElement) => renderToString(el);
const css = readFileSync(path.join(process.cwd(), "src/styles/rich-record-header.css"), "utf8");

const fields = [
  { label: "Account", value: "Sadeem Living", href: "/accounts/a1" },
  { label: "Value", value: "SAR 5,956,930" },
  { label: "Margin", value: "14.7%" },
  { label: "Close", value: "15 Jan 2027" },
  { label: "Fifth", value: "FIFTH-NODE" },
];
const tabs = [{ id: "lines", label: "Lines", count: 6 }, { id: "related", label: "Related" }, { id: "details", label: "Details" }];
const base = {
  backHref: "/pipeline", backLabel: "Pipeline", title: "Precast villas", reference: "OPP-0010", status: { label: "Proposal", tone: "blue" },
  fields, stages: { labels: ["Qualify", "Proposal", "Negotiation", "Won"], current: 1 },
  primary: createElement("button", null, "PRIMARY-NODE"), secondary: createElement("button", null, "SECOND-NODE"), menu: createElement("button", null, "MENU-NODE"),
  tabs, activeTab: "lines", hrefFor: (id: string) => `/pipeline/x?tab=${id}`,
};

describe("RichRecordHeader", () => {
  const out = html(createElement(RichRecordHeader, base));
  it("puts the title, reference and status on one row with the one primary button and the menu", () => {
    expect(out).toContain("<h1");
    expect(out).toContain("Precast villas");
    expect(out).toContain("OPP-0010");
    expect(out).toContain("Proposal");
    expect(out.match(/PRIMARY-NODE/g)).toHaveLength(1);
    expect(out).toContain("SECOND-NODE");
    expect(out).toContain("MENU-NODE");
    expect(out).toContain('id="settings-header-actions"');
  });
  it("shows at most four key fields and drops the fifth", () => {
    expect(RICH_HEADER_MAX_FIELDS).toBe(4);
    expect((out.match(/rich-rh__field"/g) ?? []).length).toBe(4);
    expect(out).not.toContain("FIFTH-NODE");
  });
  it("links a field that points at a record and leaves the others plain", () => {
    expect(out).toContain('href="/accounts/a1"');
    expect(out).toContain("Sadeem Living");
  });
  it("draws the thin stage bar with the name and the position", () => {
    expect(out).toMatch(/Stage <b>Proposal<\/b> · 2 of 4/);
    expect(out).toContain('data-state="done"');
    expect(out).toContain('data-state="current"');
    expect(out).toContain('data-state="todo"');
  });
  it("marks every stage done once the last is finished", () => {
    const done = html(createElement(RichRecordHeader, { ...base, stages: { labels: ["Qualify", "Won"], current: 1, allDone: true } }));
    expect(done).not.toContain('data-state="todo"');
    expect(done).not.toContain('data-state="current"');
    expect(done).toMatch(/Stage <b>Won<\/b> · 2 of 2/);
  });
  it("keeps the work tab first in the strip and marks the active one", () => {
    expect(out.indexOf("Lines")).toBeLessThan(out.indexOf("Related"));
    expect(out).toContain('aria-selected="true"');
  });
  it("clamps an unknown stage into the list", () => {
    expect(clampStage(-1, 4)).toBe(0);
    expect(clampStage(9, 4)).toBe(3);
  });
  it("hides a single tab strip", () => {
    expect(html(createElement(RichRecordHeader, { ...base, tabs: [tabs[0]] }))).not.toContain('role="tablist"');
  });
});

describe("rich-record-header.css (phone)", () => {
  it("scopes every rule under the Rich attribute", () => {
    const rules = css.split("\n").filter((l) => /\{/.test(l) && !/^\s*@media|^\/\*/.test(l));
    for (const l of rules) expect(l.trimStart().startsWith('[data-rich="true"]')).toBe(true);
  });
  it("shows two key fields on a phone, makes the stage bar full width and keeps targets at 44px", () => {
    expect(css).toMatch(/@media \(max-width: 780px\)[\s\S]*data-n="3"[\s\S]*display: none/);
    expect(css).toMatch(/\.rich-rh__segs \{ width: 100%; \}/);
    expect(css).toContain("min-height: 44px");
  });
  it("lets the header scroll away on a phone: only the tabs and the slim row stay", () => {
    const phone = css.slice(css.indexOf("@media (max-width: 780px)"));
    expect(phone).toMatch(/\.rich-rh\.bpm-record-head \{ display: contents; \}/);
    expect(phone).toMatch(/\.rich-rh__tabs \{ position: sticky;/);
    expect(phone).toMatch(/\[data-compact="true"\] \.rich-rh__top \{\s*position: sticky;/);
  });
  it("uses tokens, not hex colours", () => {
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);
  });
});

describe("Related list", () => {
  const cols: FlowColumnText[] = [
    { rank: 1, docs: [{ key: "l", kind: "lead", id: "1", ref: "LEAD-1", status: "Converted", amount: null, currency: null, tone: "done", href: "/leads/1", date: null, amountText: null }] },
    { rank: 2, docs: [{ key: "o", kind: "opportunity", id: "2", ref: "OPP-0010", status: "Proposal", amount: 5, currency: "SAR", tone: "open", href: "/pipeline/2", date: null, current: true, amountText: "SAR 5" }] },
    { rank: 4, docs: [], planned: { kind: "standard_quote", label: "Standard quote" } },
  ];
  it("lists one row per linked record with kind, ref and a status dot, and skips the planned step", () => {
    const rows = flowRows(cols);
    expect(rows).toHaveLength(2);
    const out = html(createElement(RelatedRows, { rows }));
    expect(out).toContain("Lead");
    expect(out).toContain("LEAD-1");
    expect(out).toContain('data-tone="done"');
    expect(out).toContain('href="/leads/1"');
    expect(out).toContain('aria-current="page"');
    expect(out).not.toContain('href="/pipeline/2"');
  });
  it("says so when nothing is linked", () => {
    expect(html(createElement(RelatedRows, { rows: [] }))).toContain("Nothing is linked");
  });
});
