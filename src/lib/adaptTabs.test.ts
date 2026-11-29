import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { tipTextProblems } from "@/lib/infoTip";
import { ADAPT_TABS_TIP } from "@/components/AdaptTabsPanel";
import { ADAPT_TAB_IDS, LOCKED_TAB, cleanHiddenTabs, isAdaptTabsObject, shownTabs } from "./adaptTabs";

const ROOT = path.resolve(__dirname, "../..");
const read = (p: string) => readFileSync(path.join(ROOT, p), "utf8");
const tabs = ["overview", "budget", "wbs", "buyout"].map((id) => ({ id }));
const ids = (list: { id: string }[]) => list.map((t) => t.id);

describe("which tabs the strip shows", () => {
  it("hides what was hidden, keeps the order, and never hides Overview", () => {
    expect(ids(shownTabs(tabs, ["wbs", "overview"]))).toEqual(["overview", "budget", "buyout"]);
  });

  it("still shows a hidden tab while it is open, so a button that leads there works", () => {
    expect(ids(shownTabs(tabs, ["wbs", "buyout"], "buyout"))).toEqual(["overview", "budget", "buyout"]);
  });

  it("shows a tab nobody has chosen about", () => {
    expect(ids(shownTabs(tabs, []))).toEqual(ids(tabs));
  });

  it("keeps only the object's own tab ids from what was sent", () => {
    expect(cleanHiddenTabs("contract_project_tabs", ["wbs", "wbs", "overview", "bid", "x", 3])).toEqual(["wbs"]);
    expect(cleanHiddenTabs("tender_tabs", { hidden: ["bid"] })).toEqual([]);
    for (const list of Object.values(ADAPT_TAB_IDS)) expect(list as readonly string[]).not.toContain(LOCKED_TAB);
    expect(isAdaptTabsObject("quote")).toBe(false);
    expect(isAdaptTabsObject("toString")).toBe(false);
  });

  it("lists every tab the two pages draw", () => {
    const project = read("src/app/(app)/contract-projects/[id]/page.tsx");
    for (const id of ADAPT_TAB_IDS.contract_project_tabs) expect(project, id).toContain(`id: "${id}"`);
    const tender = read("src/app/(app)/pipeline/[id]/OpportunityDetailClient.tsx");
    for (const id of ADAPT_TAB_IDS.tender_tabs) expect(tender, id).toContain(`id: "${id}"`);
  });
});

describe("who may change it", () => {
  it("only an admin saves a tab choice, and the workspace comes from the session", () => {
    const route = read("src/app/api/layouts/[object]/route.ts");
    const patch = route.slice(route.indexOf("export async function PATCH"));
    expect(patch).toMatch(/isAdaptTabsObject\(object\) && role !== "admin"[\s\S]{0,120}status: 403/);
    expect(patch).toContain("cleanHiddenTabs(object, layout)");
    expect(patch).not.toMatch(/body\.tenant/);
  });

  it("both pages offer it to admins only", () => {
    expect(read("src/app/(app)/pipeline/[id]/page.tsx")).toMatch(/canAdapt: role === "admin"/);
    expect(read("src/app/(app)/contract-projects/[id]/page.tsx")).toMatch(/adapt=\{role === "admin" \?/);
  });

  it("the explanation fits behind an i", () => {
    expect(tipTextProblems(ADAPT_TABS_TIP)).toEqual([]);
  });
});
