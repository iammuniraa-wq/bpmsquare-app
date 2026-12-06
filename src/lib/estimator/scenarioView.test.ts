import { describe, it, expect } from "vitest";
import { applicationOf, chartRows, hasScenarioTab, headlineOf, parseValues, valuesFor, valuesText } from "./scenarioView";
import { buildLevers, defsForLever, runScenarios } from "./scenarios";
import { PCBS_HOLLOW_CORE_STARTER } from "@/extensions/pcbs/estimator/hollowCore";
import { PRECAST_VILLA_STARTER } from "./starterTemplates";
import { computeEstimate } from "./compute";
import { initialValues, toParams } from "@/components/estimator/InputsForm";

const T = PCBS_HOLLOW_CORE_STARTER;
const params = toParams(T.inputs, initialValues(T.inputs));
const base = { template: T, params, margin_pct: 15, vat_pct: 15 };

describe("which templates get the Scenarios tab", () => {
  it("only those with a Basis group (the precast ones), never an older template", () => {
    expect(hasScenarioTab(T)).toBe(true);
    expect(hasScenarioTab(PRECAST_VILLA_STARTER)).toBe(false);
    expect(hasScenarioTab(null)).toBe(false);
  });
});

describe("the headline", () => {
  const res = computeEstimate(T, params, { margin_pct: 15, vat_pct: 15 });
  if (!res.ok) throw new Error("compute failed");
  const h = headlineOf(res.summary, res.lines)!;
  it("reads the area and volume from the basis lines and divides the price by them", () => {
    expect(h.area_m2).toBeCloseTo(1200.96, 2);
    expect(h.volume_m3).toBeCloseTo(180.144, 3);
    expect(h.per_m2).toBeCloseTo(h.price / 1200.96, 6);
    expect(h.per_m3).toBeCloseTo(h.price / 180.144, 6);
  });
  it("names the biggest cost line (never a basis line) and its share", () => {
    expect(h.driver).not.toBeNull();
    expect(h.driver!.share).toBeGreaterThan(0);
    expect(h.driver!.share).toBeLessThanOrEqual(1);
    expect(h.driver!.name).not.toMatch(/^Slabs/);
  });
  it("is null when there is no price yet", () => {
    expect(headlineOf(null, res.lines)).toBeNull();
  });
});

describe("the chart rows", () => {
  const lever = buildLevers(T, params, 15).find((l) => l.id === "input:hc_thk")!;
  const defs = defsForLever(lever, ["200", "265", "320"].filter((v) => v !== String(params.hc_thk)), params, 15);
  const results = runScenarios(base, defs);
  it("marks the estimate as it is current, scales to the longest bar and gives the change against it", () => {
    const rows = chartRows(results, "price");
    expect(rows[0]).toMatchObject({ ok: true, current: true, delta: null });
    const widths = rows.filter((r) => r.ok).map((r) => (r as { width: number }).width);
    expect(Math.max(...widths)).toBe(1);
    const second = rows[1];
    if (second.ok) expect(second.delta).not.toBeNull();
  });
  it("a scenario that cannot be computed keeps its row with the reason", () => {
    const rows = chartRows([{ ok: false, id: "x", label: "X", reason: "no" }], "cost");
    expect(rows[0]).toEqual({ ok: false, id: "x", label: "X", reason: "no" });
  });
});

describe("choosing values", () => {
  it("parses a typed list: positive numbers, no repeats, at most eight", () => {
    expect(parseValues("200, 265;320 320 abc -5 0")).toEqual([200, 265, 320]);
    expect(parseValues("1 2 3 4 5 6 7 8 9 10")).toHaveLength(8);
  });
  it("a percent lever takes negative values", () => {
    const lever = buildLevers(T, params, 15).find((l) => l.kind === "rate")!;
    expect(valuesFor(lever, "-10, 10, 0", [])).toEqual([-10, 10]);
    expect(valuesText(lever)).toBe("-10, 10");
  });
  it("a choice lever takes what was picked", () => {
    const lever = buildLevers(T, params, 15).find((l) => l.editor === "choice")!;
    expect(valuesFor(lever, "ignored", ["a"])).toEqual(["a"]);
  });
});

describe("use this scenario", () => {
  it("turns the change into form values and a margin, and names the rate changes it cannot carry", () => {
    expect(applicationOf({ inputs: { hc_thk: "265", hc_span_m: 7.5, flag: true }, margin_pct: 12 })).toEqual({
      values: { hc_thk: "265", hc_span_m: "7.5", flag: true }, margin: "12", ratesNotApplied: [],
    });
    expect(applicationOf({ rate_mult: { cement: 1.1 } })).toEqual({ values: {}, margin: null, ratesNotApplied: ["cement"] });
  });
});
