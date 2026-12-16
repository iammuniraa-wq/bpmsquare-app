import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { flowCosting, type CostSource } from "./flowCost";

const row = (id: string, p: Record<string, unknown> = {}) => ({ id, qty: 10, rate: 100, discount_pct: 0, amount: 1000, unit_cost: null, is_selected: true, break_of: null, group_id: null, group_type: null, break_qty: null, ...p });
const sources = new Map<string, CostSource>([["a", { kind: "estimate", ref: "EST-0012", href: "/estimates/1" }]]);

describe("the quoted cost on the project's BOQ", () => {
  it("gives each line its price, cost, margin and source", () => {
    const c = flowCosting([row("a", { unit_cost: 80 }), row("b")], { currency: "SAR", sources })!;
    expect(c.lines.a).toEqual({ price: 1000, cost: 800, pct: 20, source: sources.get("a") });
    expect(c.lines.b).toEqual({ price: 1000, cost: null, pct: null, source: null });
  });
  it("measures the margin on the costed lines only and says how many have none", () => {
    const c = flowCosting([row("a", { unit_cost: 80 }), row("b")], { currency: null, sources })!;
    expect(c.total).toEqual({ price: 2000, cost: 800, margin: 200, pct: 20, uncosted: 1 });
  });
  it("counts the line discount and shows a loss as a loss", () => {
    const c = flowCosting([row("a", { discount_pct: 50, amount: 500, unit_cost: 60 })], { currency: null, sources })!;
    expect(c.lines.a).toMatchObject({ price: 500, cost: 600, pct: -20 });
  });
  it("a cost of zero is a cost; no cost at all means nothing to show", () => {
    expect(flowCosting([row("a", { unit_cost: 0 })], { currency: null, sources })!.lines.a.cost).toBe(0);
    expect(flowCosting([row("a"), row("b")], { currency: null, sources })).toBeNull();
  });
  it("is loaded only for a person who may open the quote and the costing behind it", () => {
    const page = readFileSync(path.resolve(__dirname, "../../components/projectFlow/ProjectFlowPage.tsx"), "utf8");
    expect(page).toContain("quoteHref && (estimates?.view || rfqs?.view) ? loadFlowCosting(");
    const server = readFileSync(path.resolve(__dirname, "flowCostServer.ts"), "utf8");
    expect(server.match(/\.from\(/g)!.length).toBe(server.match(/\.eq\("tenant_id", tenantId\)/g)!.length);
  });
});
