// Scenarios: "what if we did it another way" for ANY estimate, side by side, without saving over it.
//
// A scenario is the estimate's own template, recomputed with ONE thing changed: a choice (slab thickness), a number (mould
// repetitions, distance to site), a rate (grey cement +/- 10 percent) or the margin. Every figure is the same pure engine the
// estimate itself uses (`computeEstimate`), so a scenario that changes nothing reproduces the estimate to the cent, and the one the
// person picks ("use this scenario") is simply those inputs written back to the estimate. Nothing here touches a database.
//
// Held fixed: product-priced unit costs (carried from the estimate). A change to an input that decides WHICH product a line is
// priced from (`match.from`) is reported as "needs the catalogue" instead of being priced with the old product's cost.
//
// The win chance is a deliberately simple, ILLUSTRATIVE curve (a logistic in the price, see `winChance`), because nothing in the
// product knows the market. Its two numbers are the person's to set from their own bid history; it is a way to see the trade-off
// between margin and chance, not a forecast.

import { computeEstimate } from "./compute";
import type { ComputedLine, ScheduleQty } from "./compute";
import { isBasisLine, isCheckLine, measuresOf } from "./basis";
import { priceForCost, quotedPrice } from "./quoteLines";
import { rangedRates } from "./simulation";
import type { EstimateTemplateBody, TemplateInput } from "./types";

export type ScenarioValue = number | string | boolean;

export type ScenarioChange = {
  inputs?: Record<string, ScenarioValue>;
  /** Rate key to multiplier (1.1 = ten percent dearer). */
  rate_mult?: Record<string, number>;
  margin_pct?: number;
};

export type ScenarioDef = { id: string; label: string; change: ScenarioChange };

export type ScenarioBase = {
  template: EstimateTemplateBody;
  params: Record<string, unknown>;
  margin_pct: number;
  vat_pct: number;
  unit_costs?: Readonly<Record<string, number>>;
  schedule?: readonly ScheduleQty[];
};

export type WinModel = {
  /** The price that wins half the time, as percent above the CURRENT estimate's cost. */
  mid_pct: number;
  /** How quickly the chance falls as the price rises: the price move, in percent of that mid price, that takes it from 50% to about 27%. */
  spread_pct: number;
};

export const DEFAULT_WIN_MODEL: WinModel = { mid_pct: 15, spread_pct: 4 };

export type ScenarioResult =
  | {
      ok: true;
      id: string;
      label: string;
      cost: number;
      /** Before VAT, in whole units, as a customer is quoted. */
      price: number;
      margin_pct: number;
      margin_amount: number;
      area_m2: number | null;
      volume_m3: number | null;
      per_m2: number | null;
      per_m3: number | null;
      /** The single dearest line and its share of the cost. */
      driver: { name: string; share: number } | null;
      /** Plain-words warnings from the template's own checks (zero-cost lines in the "Checks" group). */
      checks: string[];
      unpriced: string[];
      /** Illustrative chance of winning at this price, 0..1, and the profit that chance is worth. */
      win: number;
      expected_profit: number;
    }
  | { ok: false; id: string; label: string; reason: string };

// ── The win curve ────────────────────────────────────────────────────────────

/** Logistic in the price: 50% at the mid price, falling as the price rises. Price and mid price in the same money. */
export function winChance(price: number, midPrice: number, spreadPct: number): number {
  if (!(price > 0) || !(midPrice > 0)) return 0;
  const s = Math.max(0.5, spreadPct) / 100;
  const z = (price - midPrice) / (midPrice * s);
  const p = 1 / (1 + Math.exp(z));
  return Math.min(1, Math.max(0, p));
}

export function midPriceOf(baseCost: number, model: WinModel): number {
  return baseCost * (1 + model.mid_pct / 100);
}

// ── Running scenarios ────────────────────────────────────────────────────────

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** True when one of the changed inputs decides which catalogue product a rule is priced from. */
export function changesProductChoice(template: EstimateTemplateBody, keys: readonly string[]): boolean {
  if (keys.length === 0) return false;
  return template.rules.some((r) => r.cost.kind === "product" && (r.cost.match?.from ?? []).some((k) => keys.includes(k)));
}

function withRates(template: EstimateTemplateBody, mult: Record<string, number> | undefined): EstimateTemplateBody {
  if (!mult || Object.keys(mult).length === 0) return template;
  return {
    ...template,
    // The risk range is dropped: a scaled value may leave it, and a scenario does not use it.
    rates: template.rates.map((r) => {
      const m = mult[r.key];
      if (m === undefined || !Number.isFinite(m) || m < 0) return r;
      const { low: _low, high: _high, ...rest } = r;
      void _low; void _high;
      return { ...rest, value: Math.round(r.value * m * 1e6) / 1e6 };
    }),
  };
}

function biggestLine(lines: readonly ComputedLine[], cost: number): { name: string; share: number } | null {
  let best: ComputedLine | null = null;
  for (const l of lines) {
    if (l.cost_total === null || isBasisLine(l) || isCheckLine(l)) continue;
    if (!best || l.cost_total > (best.cost_total ?? 0)) best = l;
  }
  return best && cost > 0 ? { name: best.description, share: (best.cost_total ?? 0) / cost } : null;
}

/** One scenario: the base with the change applied. `baseCost` and `win` carry the market assumption. */
export function runScenario(base: ScenarioBase, def: ScenarioDef, baseCost: number, win: WinModel): ScenarioResult {
  const change = def.change;
  const inputKeys = Object.keys(change.inputs ?? {});
  if (changesProductChoice(base.template, inputKeys)) {
    return { ok: false, id: def.id, label: def.label, reason: "This choice changes which catalogue product is used, so it needs the catalogue's price. Change it on the estimate instead." };
  }
  const params = { ...base.params, ...(change.inputs ?? {}) };
  const margin = change.margin_pct ?? base.margin_pct;
  if (!Number.isFinite(margin) || margin < 0 || margin > 1000) return { ok: false, id: def.id, label: def.label, reason: "The margin must be between 0 and 1000 percent." };
  const res = computeEstimate(withRates(base.template, change.rate_mult), params, {
    margin_pct: margin, vat_pct: base.vat_pct, unit_costs: base.unit_costs as Record<string, number> | undefined,
    schedule: base.schedule ? [...base.schedule] : undefined,
  });
  if (!res.ok) return { ok: false, id: def.id, label: def.label, reason: res.issues[0]?.message ?? "This scenario does not compute." };
  const cost = res.summary.cost_total;
  const price = quotedPrice(priceForCost(cost, margin));
  const m = measuresOf(res.lines);
  const checks = res.lines.filter((l) => isCheckLine(l) && l.qty > 0).map((l) => l.description);
  const p = winChance(price, midPriceOf(baseCost, win), win.spread_pct);
  return {
    ok: true, id: def.id, label: def.label, cost, price, margin_pct: margin, margin_amount: price - cost,
    area_m2: m.area_m2, volume_m3: m.volume_m3,
    per_m2: m.area_m2 ? price / m.area_m2 : null, per_m3: m.volume_m3 ? price / m.volume_m3 : null,
    driver: biggestLine(res.lines, cost), checks, unpriced: res.unpriced,
    win: p, expected_profit: p * (price - cost),
  };
}

/** The current estimate first, then every scenario. The base cost sets the market assumption of the win curve. */
export function runScenarios(base: ScenarioBase, defs: readonly ScenarioDef[], win: WinModel = DEFAULT_WIN_MODEL): ScenarioResult[] {
  const current = computeEstimate(base.template, base.params, {
    margin_pct: base.margin_pct, vat_pct: base.vat_pct, unit_costs: base.unit_costs as Record<string, number> | undefined,
    schedule: base.schedule ? [...base.schedule] : undefined,
  });
  const baseCost = current.ok ? current.summary.cost_total : 0;
  return defs.map((d) => runScenario(base, d, baseCost, win));
}

/** The margin that earns the most in expectation under the win curve (range and step in percent), with that expectation. */
export function bestMargin(cost: number, baseCost: number, win: WinModel, range: { from: number; to: number; step: number } = { from: 0, to: 40, step: 0.5 }): { margin_pct: number; expected_profit: number } {
  let best = { margin_pct: range.from, expected_profit: -Infinity };
  for (let m = range.from; m <= range.to + 1e-9; m += range.step) {
    const price = quotedPrice(priceForCost(cost, m));
    const e = winChance(price, midPriceOf(baseCost, win), win.spread_pct) * (price - cost);
    if (e > best.expected_profit) best = { margin_pct: Math.round(m * 100) / 100, expected_profit: e };
  }
  return best;
}

// ── Levers: what a person can vary ───────────────────────────────────────────

export type Lever = {
  id: string;
  kind: "input" | "rate" | "margin";
  label: string;
  /** The input or rate this lever moves (absent for the margin). */
  key?: string;
  unit?: string;
  /** What the lever starts with: the values to compare. A person can edit number values; choices are fixed. */
  values: { value: ScenarioValue; label: string }[];
  /** "choice": pick from the options; "number": typed values; "percent": percent change; "margin": margin points. */
  editor: "choice" | "number" | "percent" | "margin";
};

const round3 = (n: number): number => Math.round(n * 1000) / 1000;

function numberValues(i: TemplateInput, current: number): number[] {
  const given = Array.isArray(i.scenario_values) ? i.scenario_values : null;
  const raw = given && given.length > 0 ? given : [current * 0.5, current * 1.5, current * 2];
  const seen = new Set<number>([round3(current)]);
  const out: number[] = [];
  for (const v of raw) {
    const r = round3(v);
    if (!Number.isFinite(r) || seen.has(r)) continue;
    if (i.min !== undefined && r < i.min) continue;
    if (i.max !== undefined && r > i.max) continue;
    seen.add(r);
    out.push(r);
  }
  return out.sort((a, b) => a - b);
}

/** Every thing worth varying in this template: choices first, then numbers, then rate swings, then the margin. */
export function buildLevers(template: EstimateTemplateBody, params: Record<string, unknown>, margin_pct: number): Lever[] {
  const levers: Lever[] = [];
  for (const i of template.inputs) {
    if (i.type === "select" && (i.options?.length ?? 0) > 1) {
      levers.push({
        id: `input:${i.key}`, kind: "input", key: i.key, label: i.label, ...(i.unit ? { unit: i.unit } : {}), editor: "choice",
        values: (i.options ?? []).map((o) => ({ value: o.key, label: o.label })),
      });
    }
  }
  // Several groups can carry the same label ("Number" for wall panels, columns, beams): name the group so the list is not five "Number".
  const labelCount = new Map<string, number>();
  for (const i of template.inputs) if (i.type === "number") labelCount.set(i.label, (labelCount.get(i.label) ?? 0) + 1);
  for (const i of template.inputs) {
    if (i.type !== "number") continue;
    const cur = num(params[i.key]) ?? (typeof i.default === "number" ? i.default : null);
    if (cur === null || cur <= 0) continue;
    const vals = numberValues(i, cur);
    if (vals.length === 0) continue;
    levers.push({
      id: `input:${i.key}`, kind: "input", key: i.key, label: (labelCount.get(i.label) ?? 0) > 1 && i.section ? `${i.section}: ${i.label}` : i.label, ...(i.unit ? { unit: i.unit } : {}), editor: "number",
      values: vals.map((v) => ({ value: v, label: `${v}${i.unit ? ` ${i.unit}` : ""}` })),
    });
  }
  // A template that names the rates its prices swing on (a risk range) offers those only, so the list is not every consumption figure and
  // table cell; one that names none offers them all.
  const ranged = rangedRates(template.rates);
  for (const r of ranged.length > 0 ? ranged : template.rates) {
    if (!(r.value > 0)) continue;
    levers.push({
      id: `rate:${r.key}`, kind: "rate", key: r.key, label: `${r.label} price`, unit: "%", editor: "percent",
      values: [{ value: -10, label: "-10%" }, { value: 10, label: "+10%" }],
    });
  }
  levers.push({
    id: "margin", kind: "margin", label: "Margin", unit: "%", editor: "margin",
    values: [-4, -2, 2, 4, 6, 10].map((d) => ({ value: round3(margin_pct + d), label: `${round3(margin_pct + d)}%` })).filter((v) => (v.value as number) >= 0),
  });
  return levers;
}

/** The scenarios for a lever and the values chosen for it: "Current" first, then each value. */
export function defsForLever(lever: Lever, values: readonly ScenarioValue[], params: Record<string, unknown>, margin_pct: number): ScenarioDef[] {
  const defs: ScenarioDef[] = [{ id: "current", label: "As estimated", change: {} }];
  for (const v of values) {
    const label = lever.values.find((x) => x.value === v)?.label ?? String(v);
    if (lever.kind === "input" && lever.key) {
      if (params[lever.key] === v) continue;
      defs.push({ id: `${lever.id}=${String(v)}`, label, change: { inputs: { [lever.key]: v } } });
    } else if (lever.kind === "rate" && lever.key && typeof v === "number") {
      defs.push({ id: `${lever.id}=${v}`, label: `${lever.label} ${label}`, change: { rate_mult: { [lever.key]: 1 + v / 100 } } });
    } else if (lever.kind === "margin" && typeof v === "number") {
      if (Math.abs(v - margin_pct) < 1e-9) continue;
      defs.push({ id: `margin=${v}`, label: `${v}% margin`, change: { margin_pct: v } });
    }
  }
  return defs;
}

// ── Reading the comparison ───────────────────────────────────────────────────

export type Pick = { id: string; reason: string };

/** The scenario to look at first: the cheapest price that passes its own checks, else the cheapest that computes. */
export function cheapestSound(results: readonly ScenarioResult[]): Pick | null {
  const ok = results.filter((r): r is Extract<ScenarioResult, { ok: true }> => r.ok && r.unpriced.length === 0);
  if (ok.length === 0) return null;
  const sound = ok.filter((r) => r.checks.length === 0);
  const pool = sound.length > 0 ? sound : ok;
  const best = pool.reduce((a, b) => (b.price < a.price ? b : a));
  return { id: best.id, reason: sound.length > 0 ? "Lowest price with no warning" : "Lowest price, but every option has a warning" };
}

/** The scenario worth the most in expectation (win chance times profit), among the sound ones. */
export function bestExpected(results: readonly ScenarioResult[]): Pick | null {
  const ok = results.filter((r): r is Extract<ScenarioResult, { ok: true }> => r.ok && r.unpriced.length === 0 && r.checks.length === 0);
  if (ok.length === 0) return null;
  const best = ok.reduce((a, b) => (b.expected_profit > a.expected_profit ? b : a));
  return { id: best.id, reason: "Highest expected profit" };
}

/** "+3.2%" / "-1.0%" of a figure against the current one; empty for the current one itself. */
export function deltaPct(value: number, current: number): number | null {
  return current > 0 && Number.isFinite(value) ? ((value - current) / current) * 100 : null;
}

/** A scenario to the inputs/margin the estimate would be saved with ("use this scenario"). */
export function changeOf(defs: readonly ScenarioDef[], id: string): ScenarioChange | null {
  return defs.find((d) => d.id === id)?.change ?? null;
}
