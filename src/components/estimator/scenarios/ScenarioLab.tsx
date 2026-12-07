"use client";

import { useMemo, useState } from "react";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import InfoTip from "@/components/ui/InfoTip";
import { moneyFormatter } from "@/lib/currency";
import { useCurrency } from "@/lib/tenant-context";
import {
  DEFAULT_WIN_MODEL, bestExpected, bestMargin, buildLevers, changeOf, cheapestSound, defsForLever, runScenarios, winChance, midPriceOf,
} from "@/lib/estimator/scenarios";
import type { ScenarioBase, ScenarioChange, ScenarioValue, WinModel } from "@/lib/estimator/scenarios";
import { METRIC_LABEL, applicationOf, chartRows, valuesFor, valuesText } from "@/lib/estimator/scenarioView";
import type { Metric } from "@/lib/estimator/scenarioView";
import { SCENARIO_TIPS } from "@/lib/estimator/scenarioTips";
import type { ScheduleQty } from "@/lib/estimator/compute";
import type { EstimateTemplateBody } from "@/lib/estimator/types";
import type { WorkspaceTemplate } from "@/components/estimator/workspace/types";

/** What the Scenarios tab needs from the working page: the figures as typed now, and the one way back ("Use"). */
export type ScenarioHost = {
  params: Record<string, number | string | boolean>;
  margin: number;
  vatPct: number;
  unitCosts?: Record<string, number>;
  schedule?: ScheduleQty[];
  canApply: boolean;
  apply: (values: Record<string, string | boolean>, margin: string | null) => void;
};

const nf = (n: number, d = 1) => n.toLocaleString("en-GB", { maximumFractionDigits: d });

/**
 * "Scenarios": the estimate recomputed with one thing changed, side by side (slab thickness, mould repetitions, margin, a price,
 * the distance to site). Everything is the estimate's own pure maths run in the browser; nothing is saved. "Use" writes the values
 * back onto the Estimate tab, where the person saves.
 */
export default function ScenarioLab({ template, host, onUsed }: { template: WorkspaceTemplate; host: ScenarioHost; onUsed: () => void }) {
  const cur = useCurrency();
  const money = useMemo(() => moneyFormatter(cur, { maximumFractionDigits: 0 }), [cur]);
  const body = useMemo<EstimateTemplateBody>(
    () => ({ geometry: template.geometry ?? undefined, inputs: template.inputs, rates: template.rates, rules: template.rules, visual: template.visual ?? undefined }),
    [template],
  );
  const levers = useMemo(() => buildLevers(body, host.params, host.margin), [body, host.params, host.margin]);
  const [leverId, setLeverId] = useState(() => levers[0]?.id ?? "margin");
  const lever = levers.find((l) => l.id === leverId) ?? levers[0];
  const [text, setText] = useState(() => (lever ? valuesText(lever) : ""));
  const [picked, setPicked] = useState<ScenarioValue[]>(() => (lever?.editor === "choice" ? lever.values.map((v) => v.value) : []));
  const [metric, setMetric] = useState<Metric>("price");
  const [table, setTable] = useState(false);
  const [win, setWin] = useState<WinModel>(DEFAULT_WIN_MODEL);
  const [chosen, setChosen] = useState<string | null>(null);

  const chooseLever = (id: string) => {
    const l = levers.find((x) => x.id === id);
    if (!l) return;
    setLeverId(id);
    setText(valuesText(l));
    setPicked(l.editor === "choice" ? l.values.map((v) => v.value) : []);
    setChosen(null);
  };

  const base = useMemo<ScenarioBase>(
    () => ({ template: body, params: host.params, margin_pct: host.margin, vat_pct: host.vatPct, unit_costs: host.unitCosts, schedule: host.schedule }),
    [body, host.params, host.margin, host.vatPct, host.unitCosts, host.schedule],
  );
  const values = useMemo(() => (lever ? valuesFor(lever, text, picked) : []), [lever, text, picked]);
  const defs = useMemo(() => (lever ? defsForLever(lever, values, host.params, host.margin) : []), [lever, values, host.params, host.margin]);
  const results = useMemo(() => runScenarios(base, defs, win), [base, defs, win]);
  const rows = useMemo(() => chartRows(results, metric), [results, metric]);

  const sound = cheapestSound(results);
  const expected = bestExpected(results);
  const current = results[0]?.ok ? results[0] : null;
  const labelOf = (id: string) => results.find((r) => r.id === id)?.label ?? "";
  const best = lever?.kind === "margin" && current ? bestMargin(current.cost, current.cost, win) : null;
  const chosenDef = chosen ? defs.find((d) => d.id === chosen) ?? null : null;
  const chosenChange: ScenarioChange | null = chosenDef ? changeOf(defs, chosenDef.id) : null;
  const app = chosenChange ? applicationOf(chosenChange) : null;

  const use = () => {
    if (!app) return;
    host.apply(app.values, app.margin);
    onUsed();
  };

  if (!lever) return null;
  return (
    <Card title="Scenarios" info={SCENARIO_TIPS.tab}>
      <div className="scn-controls" data-guide="estimate.scenarios.controls">
        <label>
          <span>What to change <InfoTip label="what to change">{SCENARIO_TIPS.lever}</InfoTip></span>
          <select value={lever.id} onChange={(e) => chooseLever(e.target.value)} aria-label="What to change">
            {levers.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
          </select>
        </label>
        {lever.editor === "choice" ? (
          <fieldset style={{ border: 0, padding: 0, margin: 0, display: "flex", flexWrap: "wrap", gap: 6 }}>
            <legend style={{ fontSize: 12, color: "var(--muted)" }}>Options to compare</legend>
            {lever.values.map((o) => {
              const on = picked.includes(o.value);
              return (
                <button key={String(o.value)} type="button" className="est-opt" aria-pressed={on} style={{ minHeight: 44, padding: "0 12px" }}
                  onClick={() => setPicked((p) => (on ? p.filter((x) => x !== o.value) : [...p, o.value]))}>{o.label}</button>
              );
            })}
          </fieldset>
        ) : (
          <label>
            <span>{lever.editor === "percent" ? "Change in percent" : "Values to compare"} <InfoTip label="values">{SCENARIO_TIPS.values}</InfoTip></span>
            <input type="text" inputMode="decimal" value={text} onChange={(e) => { setText(e.target.value); setChosen(null); }} aria-label="Values to compare" />
          </label>
        )}
        <div className="scn-seg" role="group" aria-label="Show">
          {(["price", "cost", "expected_profit"] as Metric[]).map((m) => (
            <button key={m} type="button" aria-pressed={metric === m} onClick={() => setMetric(m)}>{METRIC_LABEL[m]}</button>
          ))}
        </div>
        <InfoTip label="what is shown">{SCENARIO_TIPS.metric}</InfoTip>
        <div className="scn-seg" role="group" aria-label="View">
          <button type="button" aria-pressed={!table} onClick={() => setTable(false)}>Chart</button>
          <button type="button" aria-pressed={table} onClick={() => setTable(true)}>Table</button>
        </div>
      </div>

      {defs.length <= 1 ? (
        <p className="bpm-t-help" style={{ marginTop: 14 }}>Add a value to compare with the estimate as it is.</p>
      ) : !table ? (
        <div className="scn-chart" role="group" aria-label={`${METRIC_LABEL[metric]} for each scenario`} data-guide="estimate.scenarios.chart">
          {rows.map((r) => r.ok ? (
            <button key={r.id} type="button" className={`scn-bar${r.current ? " scn-cur" : ""}`} aria-pressed={chosen === r.id} disabled={r.current}
              title={`${r.label}: ${money(r.value)}${r.delta === null ? "" : ` (${r.delta > 0 ? "+" : ""}${nf(r.delta)}%)`}`}
              onClick={() => setChosen((c) => (c === r.id ? null : r.id))}>
              <span className="scn-name">{r.label}</span>
              <span className="scn-track">
                <span className="scn-fill" style={{ width: `${Math.max(0.5, r.width * 62)}%` }} />
                <span className="scn-val">{money(r.value)}{r.delta !== null && <em>{r.delta > 0 ? "+" : ""}{nf(r.delta)}%</em>}</span>
                {r.warning && <span className="scn-wrn">{r.warning}</span>}
              </span>
            </button>
          ) : (
            <div key={r.id} className="est-warn" role="status"><b>{r.label}</b>: {r.reason}</div>
          ))}
        </div>
      ) : (
        <div className="scn-scroll" style={{ marginTop: 12 }}>
          <table className="scn-table">
            <thead><tr><th>Scenario</th><th>Price</th><th>Cost</th><th>Margin</th><th>per m²</th><th>Win chance</th><th>Expected profit</th></tr></thead>
            <tbody>
              {results.map((r) => r.ok ? (
                <tr key={r.id}>
                  <td>{r.label}{r.checks.length > 0 ? ` (${r.checks[0]})` : ""}</td><td>{money(r.price)}</td><td>{money(r.cost)}</td><td>{nf(r.margin_pct)}%</td>
                  <td>{r.per_m2 === null ? "" : money(r.per_m2)}</td><td>{Math.round(r.win * 100)}%</td><td>{money(r.expected_profit)}</td>
                </tr>
              ) : (
                <tr key={r.id}><td colSpan={7} style={{ textAlign: "left" }}>{r.label}: {r.reason}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {defs.length > 1 && (
        <div style={{ display: "grid", gap: 8, marginTop: 12 }}>
          {(sound || expected) && (
            <div className="bpm-t-help" role="status">
              {sound && <>Lowest price with no warning: <b>{labelOf(sound.id)}</b>. </>}
              {expected && <>Highest expected profit: <b>{labelOf(expected.id)}</b>.</>}
              {best && <> Best margin for expected profit: <b>{nf(best.margin_pct)}%</b>.</>}
            </div>
          )}
          {app && app.ratesNotApplied.length > 0 && <div className="est-note">A price change is only a what-if. Change the rate in the template, or ask suppliers, to make it real.</div>}
          {host.canApply && (
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <Button variant="primary" size="md" disabled={!app || (Object.keys(app.values).length === 0 && app.margin === null)} onClick={use} style={{ minHeight: 44 }} data-guide="estimate.scenarios.use">
                {chosenDef ? `Use ${chosenDef.label}` : "Pick a scenario to use"}
              </Button>
              <InfoTip label="using a scenario">{SCENARIO_TIPS.use}</InfoTip>
            </div>
          )}
        </div>
      )}

      <details style={{ marginTop: 14 }}>
        <summary style={{ cursor: "pointer", minHeight: 44, display: "flex", alignItems: "center", gap: 6, fontSize: 13 }}>
          Win chance{current ? `: ${Math.round(winChance(current.price, midPriceOf(current.cost, win), win.spread_pct) * 100)}% at today's price (assumed curve)` : ""} <InfoTip label="win chance">{SCENARIO_TIPS.win}</InfoTip>
        </summary>
        <div className="scn-controls" style={{ marginTop: 8 }}>
          <label>
            <span>Price that wins half the time, % above cost <InfoTip label="mid price">{SCENARIO_TIPS.winMid}</InfoTip></span>
            <input type="number" inputMode="decimal" min={0} max={200} value={win.mid_pct} onChange={(e) => setWin((w) => ({ ...w, mid_pct: clamp(Number(e.target.value), 0, 200) }))} />
          </label>
          <label>
            <span>Spread, % <InfoTip label="spread">{SCENARIO_TIPS.winSpread}</InfoTip></span>
            <input type="number" inputMode="decimal" min={0.5} max={50} value={win.spread_pct} onChange={(e) => setWin((w) => ({ ...w, spread_pct: clamp(Number(e.target.value), 0.5, 50) }))} />
          </label>
          {current && <span className="bpm-t-help">At today&apos;s price: {Math.round(winChance(current.price, midPriceOf(current.cost, win), win.spread_pct) * 100)}% chance.</span>}
        </div>
      </details>
    </Card>
  );
}

function clamp(n: number, lo: number, hi: number): number {
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : lo;
}
