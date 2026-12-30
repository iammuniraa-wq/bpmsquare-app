"use client";

import { useState } from "react";
import Link from "next/link";
import type { ItemDetail, RecordState } from "../modules/buildingView";
import type { ModuleId } from "../modules/types";
import { InfoTip, SidePanel } from "../host/ui";
import { buildingApi, modulesApi, paths } from "./api";
import InputControl from "./InputControl";
import { ITEM_PILL, sourceChip } from "./buildingLogic";
import { Loadable, useLoad } from "./dataKit";
import { TIPS } from "./tips";
import { num, pill } from "./words";
import s from "./building.module.css";

const FILTERS: { id: RecordState; label: string }[] = [
  { id: "new", label: "New" }, { id: "same", label: "Same" }, { id: "differs", label: "Differs" }, { id: "left_alone", label: "Left alone" }, { id: "refused", label: "Refused" },
];
const RECORD_PILL: Record<RecordState, { label: string; tone: "neutral" | "info" | "ok" | "warn" | "bad" }> = {
  new: { label: "New", tone: "info" }, same: { label: "Same", tone: "ok" }, differs: { label: "Differs", tone: "warn" }, left_alone: { label: "Left alone", tone: "neutral" }, refused: { label: "Refused", tone: "bad" },
};
const COLUMNS = 4;

/** What one item holds: where its records come from, what happens to each, and what D365 said to a refused one. Read-only; questions change things. */
export function ItemBody({ detail, state, sourceCode, projectId, onState, onChanged }: {
  detail: ItemDetail; state: RecordState | null; sourceCode: string | null; projectId: string; onState: (s: RecordState | null) => void; onChanged?: () => Promise<unknown> | void;
}) {
  const chip = sourceChip(detail.source ?? undefined, sourceCode);
  const cols = detail.columns.slice(0, COLUMNS);
  const item = ITEM_PILL[detail.state];
  return (
    <div className={s.itemBody}>
      <div className={s.itemHead}>
        {pill(item.label, item.tone)}
        {chip ? <span className={s.chip}>Comes from {chip}</span> : null}
        <InfoTip label={detail.tip ? detail.label : "records"}>{TIPS[detail.tip as keyof typeof TIPS] ?? TIPS.itemRecords}</InfoTip>
      </div>
      {detail.input ? (
        <InputControl
          projectId={projectId} place={`${detail.module}:${detail.step}`} use={detail.input.use} system={detail.input.system} hasFile={!!detail.input.file}
          onSystem={() => modulesApi.setInput(projectId, detail.module, detail.step, "system")} onUse={(i) => modulesApi.setInput(projectId, detail.module, detail.step, i)}
          onDone={() => onChanged?.()}
        />
      ) : null}
      {detail.input?.file ? <small className={s.muted}>{detail.input.file.name} · {num(detail.input.file.rows)} rows{detail.input.file.host ? ` · ${detail.input.file.host}` : ""}</small> : null}
      {detail.note ? <p className={detail.state === "unread" ? s.warnLine : s.why}>{detail.note}</p> : null}
      <div className={s.filters} role="group" aria-label="Show records">
        <button type="button" className={s.filter} aria-pressed={state === null} onClick={() => onState(null)}>All</button>
        {FILTERS.filter((f) => detail.counts[f.id] > 0 || state === f.id).map((f) => (
          <button key={f.id} type="button" className={s.filter} aria-pressed={state === f.id} onClick={() => onState(state === f.id ? null : f.id)}>{f.label} {num(detail.counts[f.id])}</button>
        ))}
      </div>
      {detail.object ? <Link className={s.lnk} href={paths.object(projectId, detail.object)}>Open records</Link> : null}
      {detail.rows.length === 0 ? <p className={s.empty}>{detail.object ? "The records are on their own screen." : detail.state === "unread" ? "Not read from D365." : state ? "No records in this group." : "This item has no records."}</p> : (
        <div className={s.recWrap}>
          <table className={s.recTable}>
            <thead><tr><th scope="col">Key</th>{cols.map((c, i) => <th key={c.name} scope="col" className={i >= 2 ? s.wide : ""}>{c.label}</th>)}<th scope="col">State</th></tr></thead>
            <tbody>
              {detail.rows.map((r) => (
                <tr key={r.key}>
                  <th scope="row" className={s.recKey}>{r.key}{r.message ? <small className={s.refusal}>{r.message}</small> : null}</th>
                  {cols.map((c, i) => <td key={c.name} className={i >= 2 ? s.wide : ""}>{r.values[c.name] ?? ""}</td>)}
                  <td>{pill(RECORD_PILL[r.state].label, RECORD_PILL[r.state].tone)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {detail.more > 0 ? <p className={s.muted}>{num(detail.more)} more are not shown.</p> : null}
    </div>
  );
}

export default function ItemPanel({ projectId, module, step, company, sourceCode, title, onClose }: {
  projectId: string; module: ModuleId; step: string; company: string | null; sourceCode: string | null; /** Absent: the item's own name, once it is read. */ title?: string; onClose: () => void;
}) {
  const [state, setState] = useState<RecordState | null>(null);
  const load = useLoad(() => buildingApi.item(projectId, module, step, company, state), `${module}:${step}:${company ?? ""}:${state ?? ""}`);
  return (
    <SidePanel title={title ?? load.data?.label ?? "Item"} subtitle={title && load.data?.label && load.data.label !== title ? load.data.label : undefined} onClose={onClose}>
      <div className={s.panelRoot}>
        <Loadable state={load} rows={6}>
          {(d) => <ItemBody detail={d} state={state} sourceCode={sourceCode} projectId={projectId} onState={setState} onChanged={load.retry} />}
        </Loadable>
      </div>
    </SidePanel>
  );
}
