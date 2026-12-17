"use client";
// Totals: old and new side by side after the last run, differences first. Signing off happens only through the project frame's button.
import { useState } from "react";
import type { TotalsLine, TotalsView } from "../contract";
import { EmptyState, InfoTip } from "../host/ui";
import { api, errorText, type TabProps } from "./api";
import { Loadable, TIPS, useLoad } from "./dataKit";
import { money, pill, runName } from "./words";
import s from "./data.module.css";

/** Differences first, the biggest on top; the lines that match follow in their given order. */
export function sortLines(rows: TotalsLine[]): TotalsLine[] {
  const gap = (l: TotalsLine) => (l.match ? -1 : l.difference === null ? Number.MAX_SAFE_INTEGER : Math.abs(l.difference));
  return rows.map((r, i) => ({ r, i })).sort((a, b) => gap(b.r) - gap(a.r) || a.i - b.i).map((x) => x.r);
}

export function TotalsTable({ view, onWhy, onTick, locked }: {
  view: TotalsView; onWhy: (l: TotalsLine) => void; onTick?: (l: TotalsLine, checked: boolean) => void; locked?: boolean;
}) {
  const rows = sortLines(view.rows);
  const manyCompanies = new Set(rows.map((r) => r.company)).size > 1;
  const cols = manyCompanies ? 6 : 5;
  return (
    <div className={s.stack}>
      {view.can_sign ? (
        <div className={`${s.note} ${s.noteOk}`} role="status"><span><b>Old and new match.</b> You can sign off.</span></div>
      ) : view.why_not ? (
        <div className={`${s.note} ${s.noteWarn}`} role="status"><span>{view.why_not}</span></div>
      ) : null}
      <div className={s.card}>
        <div className={s.cardHead}>
          <h3>Old and new, side by side</h3>
          <InfoTip label="Totals">{TIPS.totals}</InfoTip>
          <span className={`${s.right} ${s.small} ${s.muted}`}>{[view.currency, view.run ? runName(view.run).toLowerCase() : null].filter(Boolean).join(", ")}</span>
        </div>
        <div className={s.tableWrap}>
          <table className={`${s.table} ${s.cards}`}>
            <thead>
              <tr>
                <th>Total</th>{manyCompanies ? <th>Company</th> : null}
                <th className={s.n}>Old system</th><th className={s.n}>New system</th><th className={s.n}>Difference</th><th><span className={s.sr}>Result</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((l) => (
                <tr key={`${l.metric}|${l.company}`} data-metric={l.metric}>
                  <td data-first=""><b>{l.label}</b></td>
                  {manyCompanies ? <td data-l="Company"><span className={s.mono}>{l.company}</span></td> : null}
                  <td className={s.n} data-l="Old system">
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                      {money(l.old_amount)}
                      {l.from_rows ? <InfoTip label="Old system amount">{TIPS.fromRows}</InfoTip> : null}
                    </span>
                  </td>
                  <td className={s.n} data-l="New system">{money(l.new_amount)}</td>
                  <td className={`${s.n} ${l.match ? s.same : s.diff}`} data-l="Difference">{l.difference === null ? "–" : money(l.match ? 0 : l.difference)}</td>
                  <td>
                    {l.by_hand ? (
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                        {pill(l.match ? "Checked" : "Check by hand", l.match ? "ok" : "warn")}
                        <InfoTip label="Check by hand">{TIPS.byHand}</InfoTip>
                        <label style={{ display: "inline-flex", alignItems: "center", gap: 8, minHeight: 44, cursor: "pointer" }}>
                          <input type="checkbox" checked={l.match} disabled={!onTick || locked} onChange={(e) => onTick?.(l, e.target.checked)} aria-label={`${l.label} ${l.company} checked by hand`} />
                          I checked it
                        </label>
                      </span>
                    ) : l.match ? pill("Match", "ok") : (
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                        {pill(l.new_amount === null || l.old_amount === null ? "Not read" : "Differs", l.new_amount === null || l.old_amount === null ? "warn" : "bad")}
                        <button type="button" className={s.link} onClick={() => onWhy(l)} aria-label={`See why ${l.label} differs`}>See why</button>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
              {rows.length === 0 ? <tr><td colSpan={cols} className={s.empty}>No totals for the companies that move.</td></tr> : null}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export default function TotalsTab({ id, view, act, reload }: TabProps) {
  const last = [...view.runs].sort((x, y) => y.no - x.no)[0];
  const state = useLoad(() => api.totals(id), `${id}|${last?.id ?? ""}|${last?.status ?? ""}|${view.project.stage}`);
  const [error, setError] = useState<string | null>(null);
  const tick = async (l: TotalsLine, checked: boolean) => {
    const run = state.data?.run;
    if (!run) return;
    setError(null);
    try {
      state.set(await api.checkTotal(id, { run_id: run.id, metric: l.metric, company: l.company, checked }));
      await reload();
    } catch (e) {
      setError(errorText(e));
    }
  };
  const locked = view.project.stage === "live" || view.project.stage === "cleared";
  return (
    <Loadable state={state} rows={6}>
      {(t) => t.run === null && t.rows.length === 0 ? (
        <div className={s.card}><EmptyState title="No totals yet" text="Start a test run. The totals are read from both systems when it ends." /></div>
      ) : (
        <>
          {error ? <div className={`${s.note} ${s.noteBad}`} role="alert">{error}</div> : null}
          <TotalsTable view={t} onWhy={(l) => act(`object:${l.object}:values`)} onTick={(l, c) => void tick(l, c)} locked={locked} />
        </>
      )}
    </Loadable>
  );
}
