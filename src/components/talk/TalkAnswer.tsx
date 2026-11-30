"use client";

import { Fragment, useState } from "react";
import InfoTip from "@/components/ui/InfoTip";
import { formatMoney, formatMoneyCompact, type CurrencyDef } from "@/lib/currency";
import { tenderDesk } from "@/lib/theme";
import { analyze, focusOf, NONE_KEY, valueLabel, type Answer, type Breakdown, type Item, type Margin, type Months, type Pivot, type TalkFilters } from "@/lib/talk/analyze";
import type { Explore } from "@/lib/talk/explore";
import { talkModel } from "@/lib/talk/model";
import s from "./talk.module.css";

// One full answer: headline, the filters in force, key figures, charts that filter when pressed, margin where costs are recorded, what
// stands out, how it was measured and where to go next. Every figure comes from analyze() over the rows the server matched; a press
// only adds or removes a filter.

export const TALK_TIP = "Figures are calculated from your records, not written by AI. Press a bar, slice or name to filter this answer.";
const PALETTE: readonly string[] = [...tenderDesk.bold.clients, tenderDesk.bold.others];

type Fmt = { short: (n: number) => string; long: (n: number) => string };
const fmtFor = (metric: Answer["metric"], cur: CurrencyDef): Fmt =>
  metric === "value"
    ? { short: (n) => formatMoneyCompact(n, cur, 1), long: (n) => formatMoney(n, cur) }
    : { short: (n) => n.toLocaleString("en-US"), long: (n) => n.toLocaleString("en-US") };
const sizeOf = (i: Item, metric: Answer["metric"]) => (metric === "value" ? i.value : i.count);
const colorOf = (i: Item) => i.color ?? tenderDesk.bold.others;
const share = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);

function Seg({ options, value, onChange, label }: { options: string[]; value: string; onChange: (v: string) => void; label: string }) {
  return (
    <div className={s.seg} role="group" aria-label={`Chart type for ${label}`}>
      {options.map((o) => <button key={o} type="button" aria-pressed={o === value} onClick={() => onChange(o)}>{o}</button>)}
    </div>
  );
}

function Bars({ items, metric, fmt, onPick }: { items: Item[]; metric: Answer["metric"]; fmt: Fmt; onPick?: (key: string) => void }) {
  const max = Math.max(1, ...items.map((i) => sizeOf(i, metric)));
  return (
    <ul className={s.bars}>
      {items.map((i) => {
        const body = (
          <>
            <span className={s.barLabel}>{i.label}</span>
            <span className={s.track} aria-hidden="true"><span className={s.fill} style={{ width: `${sizeOf(i, metric) > 0 ? Math.max(1, (sizeOf(i, metric) / max) * 100) : 0}%`, background: colorOf(i) }} /></span>
            <span className={s.barValue}>{fmt.short(sizeOf(i, metric))}</span>
          </>
        );
        const title = `${i.label}: ${fmt.long(sizeOf(i, metric))}${metric === "value" ? `, ${i.count}` : ""}`;
        return (
          <li key={i.key}>
            {onPick && !i.other
              ? <button type="button" className={s.bar} title={title} aria-label={`Filter to ${title}`} onClick={() => onPick(i.key)}>{body}</button>
              : <span className={s.bar} title={title}>{body}</span>}
          </li>
        );
      })}
    </ul>
  );
}

function Donut({ items, metric, fmt, onPick }: { items: Item[]; metric: Answer["metric"]; fmt: Fmt; onPick: (key: string) => void }) {
  const parts = items.filter((i) => sizeOf(i, metric) > 0);
  const total = parts.reduce((a, i) => a + sizeOf(i, metric), 0);
  const R = 54, C = 2 * Math.PI * R;
  const lengths = parts.map((i) => (sizeOf(i, metric) / total) * C);
  return (
    <div className={s.donut}>
      <svg width="150" height="150" viewBox="0 0 140 140" role="img" aria-label={parts.map((i) => `${i.label} ${share(sizeOf(i, metric), total)}%`).join(", ")}>
        {parts.map((i, n) => {
          const len = lengths[n];
          const before = lengths.slice(0, n).reduce((a, l) => a + l, 0);
          return (
            <circle key={i.key} cx="70" cy="70" r={R} fill="none" stroke={colorOf(i)} strokeWidth="24" strokeDasharray={`${Math.max(0, len - 2)} ${C - Math.max(0, len - 2)}`} strokeDashoffset={-before} transform="rotate(-90 70 70)" style={{ cursor: i.other ? "default" : "pointer" }} onClick={() => { if (!i.other) onPick(i.key); }}>
              <title>{`${i.label}: ${fmt.long(sizeOf(i, metric))} (${share(sizeOf(i, metric), total)}%)`}</title>
            </circle>
          );
        })}
        <text x="70" y="69" textAnchor="middle" className={s.donutTotal}>{fmt.short(total)}</text>
        <text x="70" y="85" textAnchor="middle" className={s.donutSub}>total</text>
      </svg>
      <ul className={s.legend}>
        {parts.map((i) => (
          <li key={i.key}>
            <button type="button" onClick={() => { if (!i.other) onPick(i.key); }} aria-label={`Filter to ${i.label}`}>
              <span className={s.swatch} style={{ background: colorOf(i) }} aria-hidden="true" />
              <span className={s.legendName}>{i.label}</span>
              <b>{share(sizeOf(i, metric), total)}%</b>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Table({ head, rows }: { head: string[]; rows: React.ReactNode[][] }) {
  return (
    <div className={s.tableWrap}>
      <table className={s.table}>
        <thead><tr>{head.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

function BreakdownPanel({ b, metric, metricLabel, fmt, onPick }: { b: Breakdown; metric: Answer["metric"]; metricLabel: string; fmt: Fmt; onPick: (key: string) => void }) {
  const options = [...(b.donutOk ? ["Donut"] : []), "Bars", "Table"];
  const [view, setView] = useState(b.donutOk && (b.dim === "stage" || b.dim === "source" || b.dim === "status") ? "Donut" : "Bars");
  const shown = options.includes(view) ? view : "Bars";
  return (
    <section className={s.panel} aria-label={b.title}>
      <div className={s.panelHead}><h3>{metricLabel} by {b.title.toLowerCase()}</h3><Seg options={options} value={shown} onChange={setView} label={b.title} /></div>
      {shown === "Donut" ? <Donut items={b.items} metric={metric} fmt={fmt} onPick={onPick} />
        : shown === "Bars" ? <Bars items={b.items} metric={metric} fmt={fmt} onPick={onPick} />
        : <Table head={[b.title, "Count", ...(metric === "value" ? [metricLabel] : [])]} rows={b.items.map((i) => [i.label, i.count, ...(metric === "value" ? [fmt.long(i.value)] : [])])} />}
    </section>
  );
}

/** The costed part of the price, read as a bridge: what it sells for, what it costs, what is left; then how much of the value that is. */
function BridgePanel({ m, money }: { m: Margin; money: Fmt }) {
  const max = Math.max(1, m.covered, m.cost);
  const steps = [
    { key: "price", label: "Costed price", value: m.covered, from: 0, color: tenderDesk.bold.clients[0] },
    { key: "cost", label: "Cost", value: m.cost, from: 0, color: tenderDesk.bold.clients[2] },
    { key: "margin", label: "Margin", value: m.margin, from: Math.max(0, Math.min(m.cost, m.covered)), color: m.margin < 0 ? tenderDesk.lost : tenderDesk.won },
  ];
  return (
    <section className={s.panel} aria-label="Price, cost and margin">
      <div className={s.panelHead}><h3>Price, cost and margin</h3></div>
      <ul className={s.bars}>
        {steps.map((x) => (
          <li key={x.key}>
            <span className={s.bar} title={`${x.label}: ${money.long(x.value)}`}>
              <span className={s.barLabel}>{x.label}</span>
              <span className={s.track} aria-hidden="true"><span className={s.fill} style={{ marginLeft: `${(x.from / max) * 100}%`, width: `${Math.max(1, (Math.abs(x.value) / max) * 100)}%`, background: x.color }} /></span>
              <span className={s.barValue}>{money.short(x.value)}</span>
            </span>
          </li>
        ))}
      </ul>
      <div className={s.cover}>
        <div className={s.coverTrack} role="img" aria-label={`${m.coveredPct}% of the value has a cost`}>
          <span style={{ width: `${m.coveredPct}%`, background: tenderDesk.won }} />
        </div>
        <p className={s.hint}>{m.coveredPct}% of {money.short(m.total)} has a cost. The rest has none recorded.</p>
      </div>
    </section>
  );
}

function MarginGroupsPanel({ g, money, onPick }: { g: NonNullable<Margin["groups"]>; money: Fmt; onPick: (dim: string, key: string) => void }) {
  const [view, setView] = useState("Bars");
  const max = Math.max(1, ...g.rows.map((r) => Math.abs(r.margin)));
  return (
    <section className={s.panel} aria-label={`Margin by ${g.title.toLowerCase()}`}>
      <div className={s.panelHead}><h3>Margin by {g.title.toLowerCase()}</h3><Seg options={["Bars", "Table"]} value={view} onChange={setView} label="margin" /></div>
      {view === "Table"
        ? <Table head={[g.title, "Margin", "Margin %", "Costed value", "Of its value"]} rows={g.rows.map((r) => [r.label, money.long(r.margin), `${r.pct}%`, money.long(r.covered), `${r.coveredPct}%`])} />
        : (
          <ul className={s.bars}>
            {g.rows.map((r) => {
              const title = `${r.label}: ${money.long(r.margin)}, ${r.pct}% margin on the ${r.coveredPct}% that has a cost`;
              return (
                <li key={r.key}>
                  <button type="button" className={s.bar} title={title} aria-label={`Filter to ${title}`} onClick={() => onPick(g.dim, r.key)}>
                    <span className={s.barLabel}>{r.label}</span>
                    <span className={s.track} aria-hidden="true"><span className={s.fill} style={{ width: `${Math.max(1, (Math.abs(r.margin) / max) * 100)}%`, background: r.margin < 0 ? tenderDesk.lost : tenderDesk.won }} /></span>
                    <span className={s.barValue}>{money.short(r.margin)} · {r.pct}%</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
    </section>
  );
}

const SERIES_COLOR: Record<string, string> = { won: tenderDesk.won, lost: tenderDesk.lost, all: tenderDesk.bold.clients[0] };

function MonthsPanel({ m, fmt }: { m: Months; fmt: Fmt }) {
  const [view, setView] = useState("Chart");
  const max = Math.max(1, ...m.rows.flatMap((r) => r.values));
  const W = 640, H = 150, step = W / m.rows.length, bw = Math.min(18, (step - 8) / m.series.length);
  return (
    <section className={`${s.panel} ${s.wide}`} aria-label={m.title}>
      <div className={s.panelHead}><h3>{m.title}</h3><Seg options={["Chart", "Table"]} value={view} onChange={setView} label={m.title} /></div>
      {view === "Table" ? <Table head={["Month", ...m.series.map((x) => x.label)]} rows={m.rows.map((r) => [r.label, ...r.values.map((v) => fmt.long(v))])} /> : (
        <>
          {m.series.length > 1 && <div className={s.key}>{m.series.map((x) => <span key={x.key}><span className={s.swatch} style={{ background: SERIES_COLOR[x.key] }} aria-hidden="true" />{x.label}</span>)}</div>}
          <div className={s.chartScroll}>
            <svg viewBox={`0 0 ${W} ${H + 22}`} className={s.columns} role="img" aria-label={m.title}>
              {[0, 0.5, 1].map((f) => <g key={f}><line x1="0" x2={W} y1={H - f * (H - 16)} y2={H - f * (H - 16)} className={s.gridLine} />{f > 0 && <text x="0" y={H - f * (H - 16) - 3}>{fmt.short(max * f)}</text>}</g>)}
              {m.rows.map((r, i) => (
                <g key={r.month}>
                  {r.values.map((v, j) => v > 0 && (
                    <rect key={m.series[j].key} x={i * step + (step - bw * m.series.length) / 2 + j * bw} y={H - (v / max) * (H - 16)} width={Math.max(2, bw - 2)} height={(v / max) * (H - 16)} rx="3" fill={SERIES_COLOR[m.series[j].key]}>
                      <title>{`${r.label} ${m.series[j].label}: ${fmt.long(v)}`}</title>
                    </rect>
                  ))}
                  <text x={i * step + step / 2} y={H + 16} textAnchor="middle">{r.label.slice(0, 3)}</text>
                </g>
              ))}
            </svg>
          </div>
        </>
      )}
    </section>
  );
}

function PivotPanel({ p, fmt, hasRate, onPick }: { p: Pivot; fmt: Fmt; hasRate: boolean; onPick: (dim: string, key: string) => void }) {
  const title = `${p.rowLabel} by ${p.colLabel.toLowerCase()}`;
  return (
    <section className={`${s.panel} ${s.wide}`} aria-label={title}>
      <div className={s.panelHead}><h3>{title}</h3><span className={s.hint}>Press a name to filter</span></div>
      <div className={s.tableWrap}>
        <table className={s.table}>
          <thead><tr><th scope="col">{p.rowLabel}</th>{p.cols.map((c) => <th key={c.key} scope="col">{c.label}</th>)}{hasRate && <th scope="col">Win rate</th>}</tr></thead>
          <tbody>
            {p.rows.map((r) => (
              <tr key={r.key}>
                <th scope="row"><button type="button" className={s.rowPick} onClick={() => onPick(p.rowDim, r.key)}>{r.label}</button></th>
                {r.cells.map((v, i) => {
                  const heat = p.max > 0 ? v / p.max : 0;
                  return <td key={p.cols[i].key} className={s.heat} data-strong={heat > 0.55 || undefined} style={v > 0 ? ({ "--heat": `${Math.round(12 + heat * 78)}%` } as React.CSSProperties) : undefined} title={`${r.label}, ${p.cols[i].label}: ${fmt.long(v)}`}>{v > 0 ? fmt.short(v) : "–"}</td>;
                })}
                {hasRate && <td><b>{r.winRate === null ? "–" : `${r.winRate}%`}</b></td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {p.more > 0 && <p className={s.hint}>{p.more} smaller rows are not shown. Filter or ask about one to see it.</p>}
    </section>
  );
}

function Icon({ warn }: { warn: boolean }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {warn ? <path d="M12 3 2 21h20L12 3zM12 10v5M12 18h.01" /> : <path d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5M12 8h.01" />}
    </svg>
  );
}

type Group = "margin" | "breakdowns" | "months" | "pivot" | "largest";
const ORDER: Record<string, Group[]> = {
  none: ["breakdowns", "months", "margin", "pivot", "largest"],
  margin: ["margin", "breakdowns", "months", "pivot", "largest"],
  client: ["breakdowns", "pivot", "largest", "margin", "months"],
  time: ["months", "breakdowns", "pivot", "margin", "largest"],
};
export const panelOrder = (focus: Answer["focus"]): Group[] => ORDER[focus ?? "none"];
/** A question about clients opens on the client chart. */
const orderedBreakdowns = (a: Answer): Breakdown[] => (a.focus === "client" ? [...a.breakdowns].sort((x, y) => Number(y.dim === "client") - Number(x.dim === "client")) : a.breakdowns);

export default function TalkAnswer({ explore, question = "", interpretation, cur, onAsk, busy = false }: {
  explore: Explore;
  /** The question as asked: the answer leads with its subject. */
  question?: string;
  /** What the question was read as: the filters the server applied, in words. */
  interpretation: string;
  cur: CurrencyDef;
  onAsk: (question: string) => void;
  busy?: boolean;
}) {
  const [filters, setFilters] = useState<TalkFilters>({});
  const answer = analyze(explore, filters, cur, PALETTE, focusOf(question));
  const model = talkModel(explore.object)!;
  const fmt = fmtFor(answer.metric, cur);
  const money = fmtFor("value", cur);
  const margin = answer.margin;
  const pick = (dim: string, key: string) => setFilters((f) => (f[dim] === key ? Object.fromEntries(Object.entries(f).filter(([k]) => k !== dim)) : { ...f, [dim]: key }));
  const chip = (dim: string, key: string) => {
    const d = model.dimensions.find((x) => x.key === dim)!;
    return `${d.label}: ${key === NONE_KEY ? "Not set" : valueLabel(explore, d, key)}`;
  };

  return (
    <div className={s.answer} data-guide="talk.answer">
      <div className={s.headline}><span>{answer.headline}</span><InfoTip label="How answers work">{TALK_TIP}</InfoTip></div>
      {Object.keys(filters).length > 0 && (
        <div className={s.filters}>
          {Object.entries(filters).map(([dim, key]) => (
            <button key={dim} type="button" className={s.filterChip} onClick={() => pick(dim, key)} aria-label={`Remove filter ${chip(dim, key)}`}>{chip(dim, key)} <span aria-hidden="true">×</span></button>
          ))}
          <button type="button" className={s.clear} onClick={() => setFilters({})}>Clear all</button>
        </div>
      )}
      <div className={s.kpis}>
        {answer.kpis.map((k) => <div key={k.label} className={s.kpi} data-tone={k.tone}><span>{k.label}</span><b>{k.value}</b><em>{k.note}</em></div>)}
      </div>
      <div className={s.panels}>
        {panelOrder(answer.focus).map((group) => (
          <Fragment key={group}>
            {group === "margin" && margin && margin.pct !== null && <BridgePanel m={margin} money={money} />}
            {group === "margin" && margin?.groups && <MarginGroupsPanel g={margin.groups} money={money} onPick={pick} />}
            {group === "margin" && margin && margin.records.length > 0 && (
              <section className={`${s.panel} ${s.wide}`} aria-label="Thinnest margins">
                <div className={s.panelHead}><h3>Thinnest margins, {model.many} with a cost</h3></div>
                <Table head={["Reference", "Name", "Costed price", "Cost", "Margin", "Margin %"]} rows={margin.records.map((r) => [r.ref ?? "–", <span key={r.id} className={s.wrap}>{r.title}</span>, money.long(r.covered), money.long(r.cost), money.long(r.margin), `${r.pct}%`])} />
              </section>
            )}
            {group === "breakdowns" && orderedBreakdowns(answer).map((b) => <BreakdownPanel key={b.dim} b={b} metric={answer.metric} metricLabel={answer.metricLabel} fmt={fmt} onPick={(key) => pick(b.dim, key)} />)}
            {group === "months" && answer.months && <MonthsPanel m={answer.months} fmt={fmt} />}
            {group === "pivot" && answer.pivot && <PivotPanel p={answer.pivot} fmt={fmt} hasRate={!!model.outcomePath} onPick={pick} />}
            {group === "largest" && answer.largest.length > 1 && (
              <section className={`${s.panel} ${s.wide}`} aria-label={`Largest ${model.many}`}>
                <div className={s.panelHead}><h3>Largest {model.many}</h3></div>
                <Table head={["Reference", "Name", answer.metricLabel]} rows={answer.largest.map((r) => [r.ref ?? "–", <span key={r.id} className={s.wrap}>{r.title}</span>, money.long(r.value)])} />
              </section>
            )}
          </Fragment>
        ))}
      </div>
      {answer.insights.length > 0 && (
        <ul className={s.insights} aria-label="What stands out">
          {answer.insights.map((i) => <li key={i.text} data-tone={i.tone}><Icon warn={i.tone === "warn"} /><span>{i.text}</span></li>)}
        </ul>
      )}
      <details className={s.how}>
        <summary>How this was measured</summary>
        {interpretation && <p>Your question was read as: {interpretation}</p>}
        <ul>{answer.definitions.map((d) => <li key={d}>{d}</li>)}</ul>
      </details>
      {answer.followUps.length > 0 && (
        <div className={s.chips}>
          {answer.followUps.map((q) => <button key={q} type="button" className={s.chip} disabled={busy} onClick={() => onAsk(q)}>{q}</button>)}
        </div>
      )}
    </div>
  );
}
