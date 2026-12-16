"use client";
// Runs: newest first, the running one with live progress and Stop, and for gaps a link to the records that did not load.
import { useState } from "react";
import type { ProjectView, RunView } from "../contract";
import { Button, EmptyState, InfoTip } from "../host/ui";
import { api, errorText, type TabProps } from "./api";
import { Meter, TIPS } from "./dataKit";
import { dash, duration, num, pill, RUN_STATUS, runName, when } from "./words";
import s from "./data.module.css";

/** The first object that has records which did not load; where "See the records" goes. */
export const firstFailed = (view: Pick<ProjectView, "objects">): string | null => view.objects.find((o) => o.included && o.failed > 0)?.id ?? null;
export const newestFirst = (runs: RunView[]): RunView[] => [...runs].sort((a, b) => b.no - a.no);

export function RunsView({ runs, activity, failedObject, stopping, error, onStop, onRecords, onStart }: {
  runs: RunView[]; activity: ProjectView["activity"]; failedObject: string | null; stopping: boolean; error: string | null;
  onStop: () => void; onRecords: () => void; onStart: () => void;
}) {
  const sorted = newestFirst(runs);
  const running = sorted.find((r) => r.status === "running");
  return (
    <div className={s.stack}>
      {error ? <div className={`${s.note} ${s.noteBad}`} role="alert">{error}</div> : null}
      <div className={s.card}>
        <div className={s.cardHead}><h3>Runs</h3><InfoTip label="Runs">{TIPS.runs}</InfoTip></div>
        {running ? (
          <div className={s.active} role="status">
            <span className={s.label}>{runName(running)}</span>
            <div className={s.grow}>
              {activity ? <Meter done={activity.done} total={activity.total} label={activity.label} /> : null}
              <span className={`${s.small} ${s.muted}`}>{activity ? `${activity.label}, ${num(activity.done)} of ${num(activity.total)}` : "Starting"}</span>
            </div>
            <Button size="sm" variant="danger" loading={stopping} onClick={onStop}>Stop</Button>
          </div>
        ) : null}
        {sorted.length === 0 ? (
          <EmptyState title="No runs yet" text="A test run loads the copy into the test system." action={<Button onClick={onStart}>Start test run</Button>} />
        ) : (
          <div className={s.tableWrap}>
            <table className={`${s.table} ${s.cards}`}>
              <thead><tr><th>Run</th><th>Started</th><th>Time</th><th className={s.n}>Loaded</th><th className={s.n}>Not loaded</th><th>Status</th></tr></thead>
              <tbody>
                {sorted.map((r) => {
                  const st = RUN_STATUS[r.status];
                  return (
                    <RunRows key={r.id} r={r}>
                      <tr data-run={r.id}>
                        <td data-first=""><b>{runName(r)}</b></td>
                        <td data-l="Started">{when(r.started_at)}</td>
                        <td data-l="Time">{r.status === "running" ? "–" : duration(r.started_at, r.finished_at)}</td>
                        <td className={s.n} data-l="Loaded">{num(r.loaded)}</td>
                        <td className={s.n} data-l="Not loaded">{dash(r.failed)}</td>
                        <td>
                          <span style={{ display: "inline-flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                            {pill(st.label, st.tone)}
                            {r.status === "gaps" && failedObject ? <button type="button" className={s.link} onClick={onRecords}>See the records</button> : null}
                          </span>
                        </td>
                      </tr>
                      {r.message && (r.status === "failed" || r.status === "gaps" || r.status === "stopped") ? (
                        <tr className={s.sub}><td colSpan={6} className={s.problem} role="alert">{r.message}</td></tr>
                      ) : null}
                    </RunRows>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

function RunRows({ children }: { r: RunView; children: React.ReactNode }) { return <>{children}</>; }

export default function RunsTab({ id, view, act, setView }: TabProps) {
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const failed = firstFailed(view);

  async function stop() {
    setStopping(true); setError(null);
    try {
      setView(await api.action(id, "stop"));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setStopping(false);
    }
  }

  return (
    <RunsView
      runs={view.runs} activity={view.activity} failedObject={failed} stopping={stopping} error={error}
      onStop={() => void stop()} onRecords={() => { if (failed) act(`object:${failed}:records`); }} onStart={() => act("run")}
    />
  );
}
