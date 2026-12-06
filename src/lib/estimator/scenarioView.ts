// What the Scenarios tab and the headline strip show, worked out from numbers (no React here, so it is testable). Pure.

import { BASIS_GROUP, isBasisLine, isCheckLine, measuresOf } from "./basis";
import type { Lever, ScenarioChange, ScenarioResult, ScenarioValue } from "./scenarios";
import type { TemplateRule } from "./types";

type Ok = Extract<ScenarioResult, { ok: true }>;

/** The Scenarios tab and the headline strip are for templates that declare their quantities in a "Basis" group (the precast ones). */
export const hasScenarioTab = (template: { rules?: readonly Pick<TemplateRule, "group">[] | null } | null | undefined): boolean =>
  (template?.rules ?? []).some((r) => r.group === BASIS_GROUP);

export type HeadlineLine = { group_key?: string | null; description?: string; qty: number; uom: string | null; cost_total: number | null };
export type HeadlineTotals = { cost_total: number; price: number; margin_pct: number; margin_amount: number };

export type Headline = {
  price: number;
  cost: number;
  margin_pct: number;
  margin_amount: number;
  area_m2: number | null;
  volume_m3: number | null;
  per_m2: number | null;
  per_m3: number | null;
  /** The dearest single line and its share of the cost. */
  driver: { name: string; share: number } | null;
  /** The template's own warnings (lines of the "Checks" group with a quantity). */
  checks: string[];
};

export function headlineOf(totals: HeadlineTotals | null, lines: readonly HeadlineLine[]): Headline | null {
  if (!totals || !(totals.price > 0)) return null;
  const m = measuresOf(lines.map((l) => ({ ...l, qty: l.qty })));
  let best: HeadlineLine | null = null;
  for (const l of lines) {
    if (l.cost_total === null || isBasisLine(l) || isCheckLine(l)) continue;
    if (!best || l.cost_total > (best.cost_total ?? 0)) best = l;
  }
  return {
    price: totals.price, cost: totals.cost_total, margin_pct: totals.margin_pct, margin_amount: totals.margin_amount,
    area_m2: m.area_m2, volume_m3: m.volume_m3,
    per_m2: m.area_m2 ? totals.price / m.area_m2 : null, per_m3: m.volume_m3 ? totals.price / m.volume_m3 : null,
    driver: best && totals.cost_total > 0 ? { name: best.description ?? "", share: (best.cost_total ?? 0) / totals.cost_total } : null,
    checks: lines.filter((l) => isCheckLine(l) && l.qty > 0).map((l) => l.description ?? ""),
  };
}

// ── The chart ────────────────────────────────────────────────────────────────

export type Metric = "price" | "cost" | "expected_profit";
export const METRIC_LABEL: Record<Metric, string> = { price: "Price", cost: "Cost", expected_profit: "Expected profit" };

export type ChartRow =
  | { ok: true; id: string; label: string; value: number; /** 0..1 of the longest bar */ width: number; /** against the first row */ delta: number | null; current: boolean; warning: string | null }
  | { ok: false; id: string; label: string; reason: string };

/** One bar per scenario, the first (the estimate as it is) marked current. Bars are drawn from zero; a negative value draws no bar. */
export function chartRows(results: readonly ScenarioResult[], metric: Metric): ChartRow[] {
  const oks = results.filter((r): r is Ok => r.ok);
  const cur = oks[0];
  const max = Math.max(0, ...oks.map((r) => r[metric]));
  return results.map((r, i): ChartRow => {
    if (!r.ok) return { ok: false, id: r.id, label: r.label, reason: r.reason };
    const base = cur ? cur[metric] : 0;
    return {
      ok: true, id: r.id, label: r.label, value: r[metric], width: max > 0 ? Math.max(0, r[metric]) / max : 0,
      delta: i > 0 && base > 0 ? ((r[metric] - base) / base) * 100 : null, current: i === 0,
      warning: r.checks[0] ?? (r.unpriced.length > 0 ? "Some lines have no price" : null),
    };
  });
}

// ── Choosing values ──────────────────────────────────────────────────────────

/** "200, 265 320" to numbers for a number lever: finite, positive, no repeats, at most 8. */
export function parseValues(text: string): number[] {
  const out: number[] = [];
  for (const part of text.split(/[\s,;]+/)) {
    if (part === "") continue;
    const n = Number(part);
    if (Number.isFinite(n) && n > 0 && !out.includes(n)) out.push(n);
    if (out.length >= 8) break;
  }
  return out;
}

/** The text a lever starts with in the "values to compare" box: its own values, comma separated (numbers only; a choice picks from a list). */
export const valuesText = (lever: Lever): string => (lever.editor === "choice" ? "" : lever.values.map((v) => String(v.value)).join(", "));

/** A typed value for a lever: a percent or margin value as typed, a number as is. */
export function valuesFor(lever: Lever, text: string, picked: readonly ScenarioValue[]): ScenarioValue[] {
  if (lever.editor === "choice") return [...picked];
  const nums = lever.editor === "percent" ? parseSigned(text) : parseValues(text);
  return nums;
}

/** Like parseValues but a percent may be negative or zero is dropped ("-10, 10"). */
function parseSigned(text: string): number[] {
  const out: number[] = [];
  for (const part of text.split(/[\s,;]+/)) {
    const n = Number(part.replace("%", ""));
    if (part !== "" && Number.isFinite(n) && n !== 0 && n >= -90 && n <= 500 && !out.includes(n)) out.push(n);
    if (out.length >= 8) break;
  }
  return out;
}

// ── "Use this scenario" ──────────────────────────────────────────────────────

export type Application = {
  /** Input values to put on the Estimate tab, as the form holds them. */
  values: Record<string, string | boolean>;
  margin: string | null;
  /** The scenario moves a rate: rates live in the template, so this part is shown but not carried over. */
  ratesNotApplied: string[];
};

export function applicationOf(change: ScenarioChange): Application {
  const values: Record<string, string | boolean> = {};
  for (const [k, v] of Object.entries(change.inputs ?? {})) values[k] = typeof v === "boolean" ? v : String(v);
  return { values, margin: change.margin_pct === undefined ? null : String(change.margin_pct), ratesNotApplied: Object.keys(change.rate_mult ?? {}) };
}

/** "SAR 331,400" without decimals for the chart labels. */
export const wholeNumber = (n: number): string => Math.round(n).toLocaleString("en-GB");
