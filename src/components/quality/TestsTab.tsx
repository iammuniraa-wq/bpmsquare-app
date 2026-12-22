"use client";

import { useState } from "react";
import Button from "@/components/ui/Button";
import EmptyState from "@/components/ui/EmptyState";
import Sparkline from "@/components/ui/Sparkline";
import StatusPill from "@/components/ui/StatusPill";
import TopAlert from "@/components/ui/TopAlert";
import type { AgeSummary } from "@/lib/quality/strength";
import { SAMPLE_LABEL, SAMPLE_TONE } from "@/lib/quality/words";
import type { QualityTestSample } from "@/lib/types";
import { day, Fold, useLoad } from "./shared";
import css from "./Quality.module.css";

type Row = QualityTestSample & { summary: AgeSummary[] };

const ageText = (a: AgeSummary) =>
  a.average !== null && a.state === "complete" ? `${a.age} d ${a.average}` : a.state === "due" || a.state === "overdue" ? `${a.age} d due` : `${a.age} d ${day(a.due).slice(0, 6)}`;

/** The latest-age averages of a mix, oldest first. */
function trends(rows: Row[]): { mix: string; values: number[] }[] {
  const by = new Map<string, number[]>();
  for (const r of [...rows].reverse()) {
    const last = r.summary[r.summary.length - 1];
    if (r.status === "cancelled" || !last || last.state !== "complete" || last.average === null) continue;
    by.set(r.mix_ref, [...(by.get(r.mix_ref) ?? []), last.average].slice(-20));
  }
  return [...by].map(([mix, values]) => ({ mix, values }));
}

export default function TestsTab({ canEdit, onOpen, onNew, version }: { canEdit: boolean; onOpen: (id: string) => void; onNew: () => void; version: number }) {
  const [status, setStatus] = useState("");
  const [mix, setMix] = useState("");
  const [page, setPage] = useState(1);
  const { data, error } = useLoad<{ samples: Row[]; total: number; per: number }>(`/api/quality/samples?${new URLSearchParams({ status, mix, page: String(page), v: String(version) })}`);
  const filtered = !!(status || mix);
  const pages = data ? Math.max(1, Math.ceil(data.total / data.per)) : 1;
  const series = trends(data?.samples ?? []);

  return (
    <div className={css.stack}>
      <TopAlert message={error} />
      <div className={css.filters}>
        <select className="bpm-input" aria-label="Status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} data-guide="quality.tests.status">
          <option value="">All</option>
          {Object.entries(SAMPLE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <input className="bpm-input" aria-label="Mix" placeholder="Mix" value={mix} onChange={(e) => { setMix(e.target.value); setPage(1); }} data-guide="quality.tests.mix" />
      </div>
      <div className={css.card}>
        {!data ? <div className={css.muted}>Loading…</div> : data.samples.length === 0 ? (
          <EmptyState title={filtered ? "Nothing matches." : "No test samples yet."} action={!filtered && canEdit ? <Button variant="primary" onClick={onNew}>New test sample</Button> : undefined} />
        ) : (
          <table className={css.table}>
            <thead><tr><th>Ref</th><th>Mix</th><th>Cast</th><th>Required</th><th>Results</th><th>Status</th></tr></thead>
            <tbody>
              {data.samples.map((s) => (
                <tr key={s.id}>
                  <td><button type="button" className={css.open} onClick={() => onOpen(s.id)} data-guide="quality.tests.open">{s.ref ?? "Sample"}</button></td>
                  <td data-label="Mix">{s.mix_ref}</td>
                  <td data-label="Cast">{day(s.cast_date)}</td>
                  <td data-label="Required">{s.required_mpa} MPa</td>
                  <td data-label="Results">{s.summary.map(ageText).join(" · ")}</td>
                  <td data-label="Status"><StatusPill label={SAMPLE_LABEL[s.status]} tone={SAMPLE_TONE[s.status]} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {pages > 1 && (
        <div className={css.row}>
          <Button disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
          <span className={css.muted}>{page} / {pages}</span>
          <Button disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</Button>
        </div>
      )}
      {series.length > 0 && (
        <Fold id="tests.mix" title="Strength by mix" count={series.length}>
          {series.map((s) => (
            <div key={s.mix} className={css.listRow}>
              <span className={css.grow}><strong>{s.mix}</strong> <span className={css.muted}>{s.values[s.values.length - 1]} MPa, {s.values.length} samples</span></span>
              <Sparkline values={s.values} label={`${s.mix}: latest ${s.values[s.values.length - 1]} MPa`} />
            </div>
          ))}
        </Fold>
      )}
    </div>
  );
}
