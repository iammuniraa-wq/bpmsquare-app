import { describe, expect, it } from "vitest";
import { computeEstimate } from "./compute";
import { bestExpected, bestMargin, buildLevers, changesProductChoice, cheapestSound, defsForLever, deltaPct, midPriceOf, runScenario, runScenarios, winChance, DEFAULT_WIN_MODEL } from "./scenarios";
import type { EstimateTemplateBody } from "./types";

// A small job: panels of one of two thicknesses at a distance, cement priced by a rate, a check line when the panel is too thick to carry.
const T: EstimateTemplateBody = {
  inputs: [
    { key: "n", label: "Panels", type: "number", default: 10, min: 0, max: 1000, unit: "nr", scenario_values: [5, 20] },
    { key: "thk", label: "Thickness", type: "select", default: "t20", options: [{ key: "t10", label: "100 mm", value: 0.1 }, { key: "t20", label: "200 mm", value: 0.2 }, { key: "t30", label: "300 mm", value: 0.3 }] },
    { key: "km", label: "Distance", type: "number", default: 100, min: 0, max: 1000, unit: "km" },
  ],
  rates: [
    { key: "free", label: "No cost", unit: "", value: 0 },
    { key: "cement", label: "Cement", unit: "per m3", value: 100, low: 80, high: 130 },
    { key: "haul", label: "Haulage", unit: "per km", value: 2 },
  ],
  rules: [
    { code: "vol", group: "Basis", description: "Concrete", uom: "m3", qty: "n * 2 * 1 * thk", component: "other", cost: { kind: "rate", rate: "free" } },
    { code: "cem", group: "Materials", description: "Cement", uom: "m3", qty: "qty_vol", component: "materials", cost: { kind: "rate", rate: "cement" } },
    { code: "trk", group: "Delivery", description: "Haulage", uom: "km", qty: "km", component: "transport", cost: { kind: "rate", rate: "haul" } },
    { code: "chk", group: "Checks", description: "Too thin for the load", uom: "check", qty: "thk < 0.15", component: "other", cost: { kind: "rate", rate: "free" } },
  ],
};
const base = { template: T, params: { thk: "t20" }, margin_pct: 20, vat_pct: 0 };

describe("scenarios", () => {
  it("reproduces the estimate itself when nothing changes", () => {
    const [cur] = runScenarios(base, [{ id: "current", label: "As estimated", change: {} }]);
    const direct = computeEstimate(T, base.params, { margin_pct: 20 });
    if (!cur.ok || !direct.ok) throw new Error("did not compute");
    expect(cur.cost).toBe(direct.summary.cost_total);
    expect(cur.price).toBe(Math.round(direct.summary.price));
    expect(cur.volume_m3).toBeCloseTo(4, 6);
    expect(cur.per_m3).toBeCloseTo(cur.price / 4, 6);
  });
  it("names the dearest line as the driver, with its share", () => {
    const [cur] = runScenarios(base, [{ id: "c", label: "c", change: {} }]);
    if (!cur.ok) throw new Error("x");
    expect(cur.driver?.name).toBe("Cement");
    expect(cur.driver!.share).toBeCloseTo(400 / 600, 6);
  });
  it("changes only what the scenario names", () => {
    const [cur, far] = runScenarios(base, [{ id: "c", label: "c", change: {} }, { id: "far", label: "far", change: { inputs: { km: 300 } } }]);
    if (!cur.ok || !far.ok) throw new Error("x");
    expect(far.cost - cur.cost).toBe(400);
    expect(far.volume_m3).toBe(cur.volume_m3);
  });
  it("scales a rate, and drops its risk range so the scaled value stays valid", () => {
    const [cur, up] = runScenarios(base, [{ id: "c", label: "c", change: {} }, { id: "up", label: "up", change: { rate_mult: { cement: 1.4 } } }]);
    if (!cur.ok || !up.ok) throw new Error("x");
    expect(up.cost - cur.cost).toBeCloseTo(0.4 * 100 * 4, 6);
  });
  it("applies a different margin to the same cost", () => {
    const [cur, m] = runScenarios(base, [{ id: "c", label: "c", change: {} }, { id: "m", label: "m", change: { margin_pct: 30 } }]);
    if (!cur.ok || !m.ok) throw new Error("x");
    expect(m.cost).toBe(cur.cost);
    expect(m.price).toBeGreaterThan(cur.price);
  });
  it("carries the template's own checks into the result", () => {
    const [thin] = runScenarios(base, [{ id: "t", label: "t", change: { inputs: { thk: "t10" } } }]);
    if (!thin.ok) throw new Error("x");
    expect(thin.checks).toEqual(["Too thin for the load"]);
  });
  it("reports a scenario that does not compute, without throwing", () => {
    const [r] = runScenarios(base, [{ id: "bad", label: "bad", change: { inputs: { km: 5000 } } }]);
    expect(r.ok).toBe(false);
    const [m] = runScenarios(base, [{ id: "m", label: "m", change: { margin_pct: -3 } }]);
    expect(m.ok).toBe(false);
  });
  it("refuses a choice that decides which catalogue product is used", () => {
    const tpl: EstimateTemplateBody = { ...T, rules: [...T.rules, { code: "p", group: "Materials", description: "Pipe", uom: "nr", qty: "n", component: "materials", cost: { kind: "product", match: { attrs: {}, from: ["thk"] } } }] };
    expect(changesProductChoice(tpl, ["thk"])).toBe(true);
    expect(changesProductChoice(tpl, ["km"])).toBe(false);
    const r = runScenario({ ...base, template: tpl, unit_costs: { p: 5 } }, { id: "x", label: "x", change: { inputs: { thk: "t10" } } }, 1000, DEFAULT_WIN_MODEL);
    expect(r.ok).toBe(false);
  });
});

describe("levers", () => {
  const levers = buildLevers(T, base.params, 20);
  it("offers choices first, then numbers, then the rates that have a range, then the margin", () => {
    expect(levers.map((l) => l.id)).toEqual(["input:thk", "input:n", "input:km", "rate:cement", "margin"]);
  });
  it("offers every rate when the template names none as a risk", () => {
    const noRange: EstimateTemplateBody = { ...T, rates: T.rates.map(({ low: _l, high: _h, ...r }) => (void _l, void _h, r)) };
    expect(buildLevers(noRange, base.params, 20).filter((l) => l.kind === "rate").map((l) => l.id)).toEqual(["rate:cement", "rate:haul"]);
  });
  it("uses the template's own suggested values, else half, one and a half and twice the current value", () => {
    expect(levers.find((l) => l.id === "input:n")!.values.map((v) => v.value)).toEqual([5, 20]);
    expect(levers.find((l) => l.id === "input:km")!.values.map((v) => v.value)).toEqual([50, 150, 200]);
  });
  it("never offers the free rate or a value outside the input's limits", () => {
    expect(levers.some((l) => l.id === "rate:free")).toBe(false);
    const t2: EstimateTemplateBody = { ...T, inputs: T.inputs.map((i) => (i.key === "km" ? { ...i, max: 150 } : i)) };
    expect(buildLevers(t2, base.params, 20).find((l) => l.id === "input:km")!.values.map((v) => v.value)).toEqual([50, 150]);
  });
  it("builds 'as estimated' first and skips the option the estimate already has", () => {
    const lever = levers.find((l) => l.id === "input:thk")!;
    const defs = defsForLever(lever, ["t10", "t20", "t30"], base.params, 20);
    expect(defs.map((d) => d.id)).toEqual(["current", "input:thk=t10", "input:thk=t30"]);
    const rate = defsForLever(levers.find((l) => l.id === "rate:cement")!, [-10, 10], base.params, 20);
    expect(rate[1].change.rate_mult).toEqual({ cement: 0.9 });
    expect(rate[2].change.rate_mult).toEqual({ cement: 1.1 });
  });
});

describe("reading the comparison", () => {
  const res = () => {
    const lever = buildLevers(T, base.params, 20).find((l) => l.id === "input:thk")!;
    return runScenarios(base, defsForLever(lever, lever.values.map((v) => v.value), base.params, 20));
  };
  it("recommends the cheapest scenario with no warning, not the cheapest overall", () => {
    const r = res();
    const thin = r.find((x) => x.id === "input:thk=t10");
    const cur = r.find((x) => x.id === "current");
    if (!thin?.ok || !cur?.ok) throw new Error("x");
    expect(thin.price).toBeLessThan(cur.price);
    expect(cheapestSound(r)?.id).toBe("current");
  });
  it("falls back to the cheapest when every option has a warning", () => {
    const tpl: EstimateTemplateBody = { ...T, rules: T.rules.map((x) => (x.code === "chk" ? { ...x, qty: "1" } : x)) };
    const r = runScenarios({ ...base, template: tpl }, [{ id: "a", label: "a", change: {} }, { id: "b", label: "b", change: { inputs: { km: 10 } } }]);
    expect(cheapestSound(r)).toEqual({ id: "b", reason: "Lowest price, but every option has a warning" });
    expect(bestExpected(r)).toBeNull();
  });
  it("returns nothing when no scenario computes", () => {
    expect(cheapestSound([{ ok: false, id: "x", label: "x", reason: "no" }])).toBeNull();
  });
  it("gives the change in percent against the current figure", () => {
    expect(deltaPct(110, 100)).toBeCloseTo(10, 9);
    expect(deltaPct(5, 0)).toBeNull();
  });
});

describe("the win curve and the margin", () => {
  it("is one half at the mid price and falls as the price rises", () => {
    expect(winChance(115, 115, 4)).toBeCloseTo(0.5, 9);
    expect(winChance(100, 115, 4)).toBeGreaterThan(0.9);
    expect(winChance(130, 115, 4)).toBeLessThan(0.1);
    expect(winChance(0, 115, 4)).toBe(0);
  });
  it("puts the mid price a set percent above the current cost", () => {
    expect(midPriceOf(1000, { mid_pct: 15, spread_pct: 4 })).toBeCloseTo(1150, 9);
  });
  it("finds a margin that earns more in expectation than the extremes", () => {
    const best = bestMargin(1000, 1000, DEFAULT_WIN_MODEL);
    expect(best.margin_pct).toBeGreaterThan(0);
    expect(best.margin_pct).toBeLessThan(40);
    const at = (m: number) => winChance(1000 * (1 + m / 100), 1150, 4) * 1000 * (m / 100);
    expect(best.expected_profit).toBeGreaterThanOrEqual(at(0));
    expect(best.expected_profit).toBeGreaterThanOrEqual(at(40));
  });
  it("lets a cheaper scenario win more often at the same margin", () => {
    const r = runScenarios(base, [{ id: "c", label: "c", change: {} }, { id: "k", label: "k", change: { inputs: { km: 10 } } }]);
    if (!r[0].ok || !r[1].ok) throw new Error("x");
    expect(r[1].win).toBeGreaterThan(r[0].win);
  });
});
