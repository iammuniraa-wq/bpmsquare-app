import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { resolveCurrency } from "@/lib/currency";
import { tipTextProblems } from "@/lib/infoTip";
import { LIST_SOURCES } from "@/lib/api/listSources";
import { filterRows, parseListQuery } from "@/lib/api/query";
import TalkAnswer, { TALK_TIP } from "@/components/talk/TalkAnswer";
import { analyze, focusOf, lastMonths, MAX_GROUPS, NONE_KEY } from "./analyze";
import { featureAllowsSource } from "./access";
import { applyCosts, lineCost } from "./cost";
import { buildExplore, explorableQuery, EXPLORE_MAX_ROWS } from "./explore";
import { TALK_MODELS } from "./model";
import { talkStarters, talkV2On } from "./starters";

const ROOT = path.resolve(__dirname, "../../..");
const read = (p: string) => readFileSync(path.join(ROOT, p), "utf8");
const SAR = resolveCurrency({ currency: "SAR" });
const PALETTE = ["a", "b", "c"];

const tender = (id: string, over: Record<string, unknown> = {}) => ({ id, ref: `OPP-${id}`, title: `Tender ${id}`, account_name: "Harbor", stage: "awarded", outcome: "won", amount: 1000, portal: "email", closed_at: "2026-11-02T10:00:00Z", ...over });
const rows = [
  tender("1"), tender("2", { account_name: "Tihama", amount: 3000 }), tender("3", { stage: "bid_lost", outcome: "lost", amount: 500, closed_at: "2026-10-05T10:00:00Z" }),
  tender("4", { stage: "estimating", outcome: "open", amount: 2000, closed_at: null }), tender("5", { stage: "no_bid", outcome: "dropped", amount: null, closed_at: null }),
];
const explore = () => buildExplore("tenders", rows, "2026-11-30")!;

describe("which questions get a full answer", () => {
  it("keeps the single chart for a top-N or a condition on a group's total", () => {
    expect(explorableQuery("group_by=stage&aggregate=sum%3Aamount&group_limit=12")).toBe(true);
    expect(explorableQuery("sort=-amount&limit=5")).toBe(false);
    expect(explorableQuery("group_by=stage&having=count%3Agt%3A3")).toBe(false);
  });

  it("keeps it for an object with no semantic layer, an empty set, and a set too large to explore", () => {
    expect(buildExplore("quotations", rows, "2026-11-30")).toBeNull();
    expect(buildExplore("tenders", [], "2026-11-30")).toBeNull();
    expect(buildExplore("tenders", Array.from({ length: EXPLORE_MAX_ROWS + 1 }, (_, i) => tender(String(i))), "2026-11-30")).toBeNull();
  });

  it("totals BOQ lines only within one tender, and leaves removed lines out", () => {
    const line = (id: string, over: Record<string, unknown> = {}) => ({ id, tender_id: "t1", tender_ref: "OPP-1", item_no: id, description: `Line ${id}`, amount: 100, status: "priced", rate_source: "past_project", unit: "M3", ...over });
    expect(buildExplore("tender_boq_lines", [line("a"), line("b", { tender_id: "t2" })], "2026-11-30")).toBeNull();
    const one = buildExplore("tender_boq_lines", [line("a"), line("b", { status: "removed", amount: 900 })], "2026-11-30")!;
    expect(one.records.map((r) => r.id)).toEqual(["a"]);
    expect(one.parentRef).toBe("OPP-1");
  });

  it("carries only the semantic layer's fields", () => {
    const got = buildExplore("tenders", [tender("1", { bid_bond_amount: 5, issuer_name: "x", secret: "y" })], "2026-11-30")!;
    expect(Object.keys(got.records[0]).sort()).toEqual(["at", "d", "id", "outcome", "ref", "title", "v"]);
    expect(Object.keys(got.records[0].d).sort()).toEqual(["client", "portal", "stage"]);
  });

  it("names only fields the shared lists can be asked about", () => {
    for (const [key, model] of Object.entries(TALK_MODELS)) {
      const known = new Set(LIST_SOURCES[key].fields.map((f) => f.path));
      const used = [model.titlePath, model.refPath, model.measure?.path, model.time?.path, model.outcomePath, model.singleParentPath === "tender_id" ? "tender_id" : null, ...model.dimensions.map((d) => d.path)];
      for (const p of used.filter(Boolean)) expect(known.has(p as string), `${key}.${p}`).toBe(true);
    }
  });
});

describe("the figures", () => {
  const a = analyze(explore(), {}, SAR, PALETTE);
  const kpi = (label: string) => a.kpis.find((k) => k.label === label);

  it("counts win rate by outcome: dropped and open tenders do not count", () => {
    expect(kpi("Win rate")).toMatchObject({ value: "67%", note: "2 won, 1 lost" });
  });

  it("adds won and open value, and says what the average is over", () => {
    expect(kpi("Won value")!.value).toBe("SAR 4.0K");
    expect(kpi("Open value")!.value).toBe("SAR 2.0K");
    expect(kpi("Average")!.note).toBe("across 4 with a value");
    expect(a.headline).toBe("SAR 4.0K won and SAR 2.0K open, across 5 tenders.");
    expect(a.insights.some((i) => i.tone === "warn" && i.text.startsWith("1 tender has no value"))).toBe(true);
  });

  it("drills by filtering, keeps each entity's colour, and keeps the chart a filter was chosen from", () => {
    const before = a.breakdowns.find((b) => b.dim === "client")!.items.find((i) => i.key === "Tihama")!.color;
    const f = analyze(explore(), { client: "Tihama" }, SAR, PALETTE);
    expect(f.analysed).toBe(1);
    expect(f.breakdowns.find((b) => b.dim === "client")!.items).toEqual([expect.objectContaining({ key: "Tihama", color: before })]);
    expect(analyze(explore(), { client: "nobody" }, SAR, PALETTE).headline).toBe("No tenders match these filters.");
  });

  it("puts a missing value under Not set, filterable", () => {
    const e = buildExplore("tenders", [tender("1"), tender("2", { account_name: null })], "2026-11-30")!;
    expect(analyze(e, {}, SAR, PALETTE).breakdowns.find((b) => b.dim === "client")!.items.map((i) => i.label)).toContain("Not set");
    expect(analyze(e, { client: NONE_KEY }, SAR, PALETTE).analysed).toBe(1);
  });

  it("charts won and lost by the month each closed, over the last twelve", () => {
    expect(lastMonths("2026-11-30")[0]).toBe("2025-12");
    expect(a.months!.title).toBe("Won and Lost by month, by date closed");
    expect(a.months!.rows.at(-1)!.values).toEqual([4000, 0]);
    expect(a.months!.rows.at(-2)!.values).toEqual([0, 500]);
  });

  it("folds a long breakdown into Other and offers a donut only for a few parts", () => {
    const e = buildExplore("tenders", Array.from({ length: 20 }, (_, i) => tender(String(i), { account_name: `C${i}` })), "2026-11-30")!;
    const clients = analyze(e, {}, SAR, PALETTE).breakdowns.find((b) => b.dim === "client")!;
    expect(clients.items).toHaveLength(MAX_GROUPS);
    expect(clients.items.at(-1)).toMatchObject({ other: true, count: 9 });
    expect(clients.donutOk).toBe(false);
  });

  it("counts, never sums, when the rows carry no money", () => {
    const e = buildExplore("cases", [{ id: "1", ref: "C-1", status: "open", account: { name: "A" } }, { id: "2", ref: "C-2", status: "open", account: { name: "B" } }], "2026-11-30")!;
    const c = analyze(e, {}, SAR, PALETTE);
    expect(c.metric).toBe("count");
    expect(c.headline).toBe("2 cases, most of them open (2).");
  });
});

describe("the answer leads with what was asked", () => {
  it("reads the subject from the question", () => {
    expect(focusOf("What margin do we have on our tenders?")).toBe("margin");
    expect(focusOf("Which clients give us the most tender value?")).toBe("client");
    expect(focusOf("How have wins moved month by month?")).toBe("time");
    expect(focusOf("How are our tenders doing?")).toBeNull();
  });

  it("opens a client question on the leading client", () => {
    expect(analyze(explore(), {}, SAR, PALETTE, "client").headline).toBe("Harbor leads with SAR 3.5K, 54% of the value, followed by Tihama with SAR 3.0K.");
  });

  it("opens a margin question on the margin, with how much of the value has a cost", () => {
    const e = applyCosts(explore(), "tender", [{ id: "a", opportunity_id: "1", line_id: "La", unit_cost: 8, removed_in_revision: false }], [{ id: "La", qty: 10, rate: 10, amount: 100 }]);
    expect(analyze(e, {}, SAR, PALETTE, "margin").headline).toBe("Margin is 20%, SAR 20 on SAR 100 of tenders with a recorded cost. That is 2% of the value.");
    expect(analyze(explore(), {}, SAR, PALETTE, "margin").headline).toBe("SAR 4.0K won and SAR 2.0K open, across 5 tenders.");
  });

  it("says when a tender's stage and result disagree", () => {
    const e = buildExplore("tenders", [tender("1"), tender("9", { stage: "awarded", outcome: "dropped" })], "2026-11-30")!;
    expect(analyze(e, {}, SAR, PALETTE).insights[0].text).toMatch(/^OPP-9: the stage and the result disagree/);
  });
});

describe("cost and margin", () => {
  const boq = (id: string, opp: string, unit: number | null, over: Record<string, unknown> = {}) => ({ id, opportunity_id: opp, line_id: `L${id}`, unit_cost: unit, removed_in_revision: false, ...over });
  const deal = (id: string, qty: number, amount: number, rate = 1) => ({ id: `L${id}`, qty, rate, amount });

  it("uses the live line's quantity and amount; no unit cost means unknown, never zero", () => {
    expect(lineCost(boq("a", "1", 8), deal("a", 10, 100))).toEqual({ priced: true, cost: 80, covered: 100 });
    expect(lineCost(boq("a", "1", null), deal("a", 10, 100))).toEqual({ priced: true, cost: 0, covered: 0 });
    expect(lineCost(boq("a", "1", 8), undefined)).toBeNull();
    expect(lineCost(boq("a", "1", 8), deal("a", 10, 100, 0))).toBeNull();
    expect(lineCost(boq("a", "1", 8, { removed_in_revision: true }), deal("a", 10, 100))).toBeNull();
  });

  it("measures margin only on the covered part and says how much that is", () => {
    const e = applyCosts(explore(), "tender", [boq("a", "1", 8), boq("b", "1", null), boq("c", "2", 15)], [deal("a", 10, 100), deal("b", 1, 900), deal("c", 100, 1200)]);
    const a = analyze(e, {}, SAR, PALETTE);
    expect(a.margin).toMatchObject({ covered: 1300, cost: 1580, margin: -280, pct: -21.5, costedLines: 2, pricedLines: 3 });
    expect(a.margin!.coveredPct).toBe(20);
    expect(a.kpis.find((k) => k.label === "Margin on costed lines")!.tone).toBe("bad");
    expect(a.insights.some((i) => i.text.includes("has no recorded cost"))).toBe(true);
    expect(a.margin!.groups!.rows.map((r) => r.key).sort()).toEqual(["Harbor", "Tihama"]);
  });

  it("shows no margin when costs were not looked for or could not be read", () => {
    expect(analyze(explore(), {}, SAR, PALETTE).margin).toBeNull();
    const failed = analyze({ ...explore(), cost: "failed" }, {}, SAR, PALETTE);
    expect(failed.margin).toBeNull();
    expect(failed.insights.some((i) => i.text.startsWith("Cost could not be read"))).toBe(true);
  });

  const files = (dir: string): string[] => readdirSync(path.join(ROOT, dir)).flatMap((n) => {
    const p = `${dir}/${n}`;
    return statSync(path.join(ROOT, p)).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(n) && !/\.test\./.test(n) ? [p] : [];
  });

  it("reaches costs from the in-app ask route and nowhere else: not the API, MCP, exports or saved reports", () => {
    const importers = files("src").filter((f) => /talk\/costServer|from "\.\/costServer"/.test(read(f)) && !f.startsWith("src/lib/talk/"));
    expect(importers).toEqual(["src/app/api/reports/ask/route.ts"]);
    const route = read("src/app/api/reports/ask/route.ts");
    expect(route).toContain('const mayCost = tenant?.features?.gcc_tender === true && tenant?.features?.pipeline === true && canViewWorkcenter(perms, "pipeline");');
    expect(route).toContain("(mayCost ? attachCosts(createAdminSupabase(), tenantId, explore) : explore)");
    // The margin instructions reach the model only for the conversation screen, so the dock and the compact panel read as before.
    expect(route).toMatch(/wantsExplore && mayCost\s*\? "A question about margin/);
    expect(read("src/lib/ai/reportCompile.ts")).toMatch(/opts\?\.fullAnswer && opts\.costs/);
    // Costs are joined after every model call that could see them.
    expect(route.slice(route.indexOf("writeInsightsSummary(anthropic"))).not.toMatch(/withCosts\(reports|writeInsightsSummary\([^)]*explore/);
    const shared = read("src/lib/api/listSources.ts");
    expect(shared.slice(shared.indexOf("tender_boq_lines: {"), shared.indexOf("projects: {", shared.indexOf("tender_boq_lines: {")))).not.toMatch(/unit_cost|markup_pct/);
    const server = read("src/lib/talk/costServer.ts");
    expect(server).toContain('.eq("tenant_id", tenantId)');
    expect(server).toContain('import "server-only"');
  }, 60_000);
});

describe("the gates and the way back", () => {
  it("offers a list only to a workspace that owns its module", () => {
    expect(featureAllowsSource({ cases: false }, "cases")).toBe(false);
    expect(featureAllowsSource({ cases: true }, "cases")).toBe(true);
    for (const f of ["src/app/api/reports/ask/route.ts", "src/app/api/reports/route.ts", "src/app/api/reports/[id]/route.ts"]) expect(read(f), f).toContain("featureAllowsSource(");
  });

  it("is on unless features.talk_v2 is literally false", () => {
    expect(talkV2On({})).toBe(true);
    expect(talkV2On(null)).toBe(true);
    expect(talkV2On({ talk_v2: "false" })).toBe(true);
    expect(talkV2On({ talk_v2: false })).toBe(false);
  });

  it("opens with questions only about lists the person may query", () => {
    expect(talkStarters(() => false)).toEqual(["How is my business doing?"]);
    expect(talkStarters((k) => k === "cases")).toEqual(["How are our service cases doing?", "How is my business doing?"]);
    expect(talkStarters(() => true)).toEqual(["How are our tenders doing?", "Which clients give us the most tender value?", "What margin do we have on our tenders?"]);
  });

  it("checks a saved report's query before keeping it", () => {
    expect(read("src/app/api/reports/route.ts")).toContain("parseListQuery(new URLSearchParams(compiledQuery), src.fields).ok");
  });

  it("filters the same rows the engine pages", () => {
    const parsed = parseListQuery(new URLSearchParams("filter=outcome:eq:won"), LIST_SOURCES.tenders.fields);
    expect(parsed.ok && filterRows(rows, parsed.query).map((r) => r.id)).toEqual(["1", "2"]);
  });
});

describe("the answer on screen", () => {
  const e = applyCosts(explore(), "tender", [{ id: "a", opportunity_id: "1", line_id: "La", unit_cost: 8, removed_in_revision: false }], [{ id: "La", qty: 10, rate: 10, amount: 100 }]);
  const out = renderToStaticMarkup(createElement(TalkAnswer, { explore: e, interpretation: "All tenders.", cur: SAR, onAsk: () => {} }));

  it("draws the headline, key figures, margin, charts, the table by stage and how it was measured", () => {
    for (const t of ["SAR 4.0K won", "Margin on costed lines", "Price, cost and margin", "Margin by client", "Value by stage", "Client by stage", "Won and Lost by month, by date closed", "How this was measured", "Largest tenders"]) expect(out, t).toContain(t);
    expect(out).not.toMatch(/NaN|undefined|Infinity/);
  });

  it("keeps its explanation behind an i", () => {
    expect(tipTextProblems(TALK_TIP)).toEqual([]);
    expect(out).not.toContain(TALK_TIP);
  });

  it("has no colour literal in its components or stylesheet", () => {
    for (const f of ["src/components/talk/TalkAnswer.tsx", "src/components/talk/TalkThread.tsx", "src/components/talk/talk.module.css"]) {
      expect(read(f).replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, ""), f).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(/);
    }
  });
});
