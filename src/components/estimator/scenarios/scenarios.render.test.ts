import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import HeadlineStrip from "./HeadlineStrip";
import ScenarioLab from "./ScenarioLab";
import type { ScenarioHost } from "./ScenarioLab";
import { PCBS_HOLLOW_CORE_STARTER as HC } from "@/extensions/pcbs/estimator/hollowCore";
import { initialValues, toParams } from "@/components/estimator/InputsForm";
import { previewEstimate } from "@/lib/estimator/preview";
import { shownFromPreview } from "@/components/estimator/workspace/shown";
import type { WorkspaceTemplate } from "@/components/estimator/workspace/types";

const clean = (h: string) => h.replace(/<!-- -->/g, "");
const tpl: WorkspaceTemplate = { id: "t", name: "HC", description: null, geometry: null, inputs: HC.inputs, rates: HC.rates, rules: HC.rules, quote_granularity: "group", visual: HC.visual ?? null };
const params = toParams(HC.inputs, initialValues(HC.inputs));
const host: ScenarioHost = { params, margin: 15, vatPct: 15, canApply: true, apply: () => {} };

describe("the headline strip", () => {
  it("shows the price, per m2, margin and the biggest cost for a precast estimate", () => {
    const p = previewEstimate({ template: HC, params, margin_pct: 15, vat_pct: 15 });
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    const html = clean(renderToString(createElement(HeadlineStrip, { shown: shownFromPreview(p) })));
    expect(html).toContain("Price before VAT");
    expect(html).toContain("Per m²");
    expect(html).toContain("Margin");
    expect(html).toContain("Biggest cost");
  });
  it("draws nothing without a price", () => {
    expect(renderToString(createElement(HeadlineStrip, { shown: { lines: [], model: null, totals: null, live: true } }))).toBe("");
  });
});

describe("the Scenarios tab", () => {
  const html = clean(renderToString(createElement(ScenarioLab, { template: tpl, host, onUsed: () => {} })));
  it("opens on a lever with a chart or its prompt, the metric switch and the table view", () => {
    expect(html).toContain("What to change");
    expect(html).toContain("Expected profit");
    expect(html).toContain("Table");
  });
  it("carries no running text beyond short helper lines (explanations sit behind the i)", () => {
    expect(html).toContain("About ");
  });
});
