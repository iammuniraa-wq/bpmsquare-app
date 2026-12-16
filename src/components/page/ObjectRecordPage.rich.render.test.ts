import { describe, expect, it, vi } from "vitest";
import { createElement as create, type ReactElement } from "react";
import { renderToString } from "react-dom/server";
import { readFileSync } from "node:fs";
import path from "node:path";

vi.mock("@/components/TabTitle", () => ({ default: () => null }));

import ObjectRecordPage from "./ObjectRecordPage";

const createElement = create as unknown as (c: unknown, p: object | null, ...kids: unknown[]) => ReactElement;
const html = (el: ReactElement) => renderToString(el);
const base = {
  backHref: "/leads", backLabel: "All leads", title: "Villa enquiry", basePath: "/leads/1",
  facts: [{ label: "Account", value: "ACME" }],
  tabs: [{ id: "a", label: "Enquiry", content: "WORK-NODE" }, { id: "b", label: "Related", content: "REL-NODE" }],
};

describe("ObjectRecordPage and the Rich record header", () => {
  it("renders the standard header, unchanged, when the page passes no rich spec (every non-Rich workspace)", () => {
    const out = html(createElement(ObjectRecordPage, base));
    expect(out).toContain("bpm-page-header");
    expect(out).toContain("kpi-grid");
    expect(out).not.toContain("rich-rh");
  });
  it("renders the Rich header when the page passes a spec", () => {
    const out = html(createElement(ObjectRecordPage, { ...base, rich: { fields: [{ label: "Account", value: "ACME" }], stages: { labels: ["New", "Won"], current: 0 } } }));
    expect(out).toContain("rich-rh");
    expect(out).not.toContain("bpm-page-header");
    expect(out).toContain("WORK-NODE");
    expect(out).toContain("Stage <b>New</b>");
  });
});

describe("every wired record page switches only on the Rich theme", () => {
  const read = (rel: string) => readFileSync(path.join(process.cwd(), rel), "utf8");
  const pages = [
    "src/app/(app)/leads/[id]/page.tsx",
    "src/app/(app)/estimates/[id]/page.tsx",
    "src/app/(app)/standard-quotes/[id]/page.tsx",
    "src/app/(app)/contract-projects/[id]/page.tsx",
    "src/app/(app)/drawings/[id]/page.tsx",
    "src/app/(app)/pipeline/[id]/page.tsx",
  ];
  for (const f of pages) {
    it(`${f} decides with isRichTenant`, () => {
      const src = read(f);
      expect(src).toMatch(/isRichTenant\(/);
      expect(src).toMatch(/rich \?|rich &&|rich=\{rich|if \(isRichTenant/);
    });
  }
  it("the plain-deal client and the push panel decide with useRichUi", () => {
    const deal = read("src/app/(app)/pipeline/[id]/OpportunityDetailClient.tsx");
    expect(deal).toMatch(/const richOn = useRichUi\(\)/);
    expect(deal).toMatch(/const richDeal = richOn && !tender/);
    expect(deal).toMatch(/const richTender = richOn && !!tender/);
    expect(read("src/components/drawings/PushPanel.tsx")).toMatch(/const rich = useRichUi\(\)/);
  });
});
