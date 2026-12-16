"use client";
// Data tab: what the old system holds, by kind. A switch leaves an object out; a row opens the object page.
import { useState } from "react";
import type { ObjectId, ObjectView } from "../contract";
import { Button, InfoTip } from "../host/ui";
import { api, errorText, type TabProps } from "./api";
import { TIPS } from "./dataKit";
import { GROUP_LABEL, GROUP_ORDER, num, pill, type Tone } from "./words";
import UploadPanel from "./UploadPanel";
import s from "./data.module.css";

type Status = { label: string; tone: Tone };

export function objectStatus(o: ObjectView): Status {
  if (!o.supported) return { label: "Not available", tone: "neutral" };
  if (!o.included) return { label: "Left out", tone: "neutral" };
  if (o.failed > 0) return { label: `${num(o.failed)} not loaded`, tone: "bad" };
  if (o.waiting > 0) return { label: `${num(o.waiting)} waiting`, tone: "warn" };
  if (o.total === 0) return { label: "Not read", tone: "info" };
  if (o.loaded >= o.total) return { label: "Loaded", tone: "ok" };
  return { label: "Ready", tone: "ok" };
}

export function Switch({ on, label, disabled, onChange }: { on: boolean; label: string; disabled?: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className={s.switch}>
      <input type="checkbox" role="switch" checked={on} disabled={disabled} aria-label={label} onChange={(e) => onChange(e.target.checked)} />
      <span className={s.track} aria-hidden="true" />
    </label>
  );
}

export type DataTableProps = {
  objects: ObjectView[];
  files: boolean;
  id: string;
  busy: ObjectId | null;
  error: string | null;
  onOpen: (o: ObjectId) => void;
  onInclude: (o: ObjectId, included: boolean) => void;
  onUpload: (o: ObjectId) => void;
};

export function DataTable({ objects, files, id, busy, error, onOpen, onInclude, onUpload }: DataTableProps) {
  const groups = GROUP_ORDER.map((id) => ({ id, label: GROUP_LABEL[id], rows: objects.filter((o) => o.group === id) })).filter((g) => g.rows.length > 0);
  if (objects.length === 0) {
    return <div className={s.card}><div className={s.empty}><b>Nothing to move yet</b>Read the old system first. The Overview shows the next step.</div></div>;
  }
  return (
    <div className={s.stack}>
      {error ? <div className={`${s.note} ${s.noteBad}`} role="alert">{error}</div> : null}
      <div className={s.card}>
        <div className={s.cardHead}><h3>Data</h3><InfoTip label="Data">{TIPS.data}</InfoTip></div>
        <div className={s.tableWrap}>
          <table className={`${s.table} ${s.cards}`}>
            <thead>
              <tr>
                <th>Data</th><th className={s.n}>Old system</th><th className={s.n}>Ready</th><th className={s.n}>Waiting</th><th>Status</th>
                <th>Move it</th>{files ? <th>File</th> : null}
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => (
                <GroupRows key={g.id} label={g.label} cols={files ? 7 : 6}>
                  {g.rows.map((o) => {
                    const st = objectStatus(o);
                    return (
                      <tr key={o.id} className={`${s.rowClick} ${o.included ? "" : s.rowOff}`} data-object={o.id} onClick={() => onOpen(o.id)}>
                        <td data-first="">
                          <button type="button" className={s.nameBtn} onClick={(e) => { e.stopPropagation(); onOpen(o.id); }}>{o.label}</button>
                        </td>
                        <td className={`${s.n} ${s.hidePhone}`} data-l="Old system">{num(o.total)}</td>
                        <td className={s.n} data-l="Ready">{num(o.ready + o.loaded)}</td>
                        <td className={`${s.n} ${s.hidePhone}`} data-l="Waiting">{o.waiting > 0 ? num(o.waiting) : "–"}</td>
                        <td>{pill(st.label, st.tone)}</td>
                        <td onClick={(e) => e.stopPropagation()} data-l="Move it">
                          <Switch
                            on={o.included}
                            label={`Move ${o.label.toLowerCase()}`}
                            disabled={!o.supported || busy === o.id}
                            onChange={(v) => onInclude(o.id, v)}
                          />
                        </td>
                        {files ? (
                          <td onClick={(e) => e.stopPropagation()} data-l="File">
                            {o.included && o.supported ? (
                              <span style={{ display: "inline-flex", gap: 8, flexWrap: "wrap" }}>
                                <Button size="sm" onClick={() => onUpload(o.id)}>Upload</Button>
                                <Button size="sm" variant="quiet" href={api.templateUrl(id, o.id)} download>Template</Button>
                              </span>
                            ) : null}
                          </td>
                        ) : null}
                      </tr>
                    );
                  })}
                </GroupRows>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function GroupRows({ label, cols, children }: { label: string; cols: number; children: React.ReactNode }) {
  return (
    <>
      <tr className={s.group}><td colSpan={cols}>{label}</td></tr>
      {children}
    </>
  );
}

export default function DataTab({ id, view, act, reload }: TabProps) {
  const [busy, setBusy] = useState<ObjectId | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [upload, setUpload] = useState<ObjectId | null>(null);
  const files = view.project.access === "files";

  async function include(object: ObjectId, included: boolean) {
    setBusy(object); setError(null);
    try {
      await api.patchObject(id, object, { included });
      await reload();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <DataTable
        objects={view.objects}
        files={files}
        id={id}
        busy={busy}
        error={error}
        onOpen={(o) => act(`object:${o}:${view.objects.find((x) => x.id === o)?.waiting ? "values" : "fields"}`)}
        onInclude={(o, v) => void include(o, v)}
        onUpload={setUpload}
      />
      {upload ? <UploadPanel id={id} view={view} object={upload} onClose={() => setUpload(null)} reload={reload} /> : null}
    </>
  );
}
