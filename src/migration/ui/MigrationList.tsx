"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ProjectListItem } from "../contract";
import { TARGET_INFO } from "../contract";
import { Button } from "../host/ui";
import { api, errorText, needsUpdate, paths } from "./api";
import { STAGE, num, pill, sourceLabel } from "./words";
import CopyPanel from "./CopyPanel";
import s from "./migration.module.css";

export type ListState =
  | { status: "loading" }
  | { status: "update" }
  | { status: "error"; message: string }
  | { status: "ready"; rows: ProjectListItem[] };

/** The list as it is drawn for each state; apart from the screen so every state can be rendered on its own. */
export function ListBody({ state, onRetry, onOpen }: { state: ListState; onRetry: () => void; onOpen: (id: string) => void }) {
  if (state.status === "loading") {
    return <div className={s.card} aria-busy="true"><div className={s.skeleton} role="status" aria-label="Loading"><i /><i /><i /><i /></div></div>;
  }
  if (state.status === "update") {
    return (
      <div className={s.card}>
        <div className={s.empty} role="status"><b>An update is needed</b>Migration opens here as soon as your administrator has finished the update.
          <span className={s.emptyAct}><Button onClick={onRetry}>Check again</Button></span>
        </div>
      </div>
    );
  }
  if (state.status === "error") {
    return (
      <div className={`${s.note} ${s.note_bad}`} role="alert"><span><b>The list could not be loaded.</b> {state.message}</span>
        <div className={s.r}><Button size="sm" onClick={onRetry}>Try again</Button></div>
      </div>
    );
  }
  if (state.rows.length === 0) {
    return (
      <div className={s.card}>
        <div className={s.empty}><b>No migration yet</b>Start with the old system you want to leave.
          <span className={s.emptyAct}><Button variant="primary" href={paths.create}>New migration</Button></span>
        </div>
      </div>
    );
  }
  return (
    <div className={s.card}>
      <div className={s.tableWrap}>
        <table className={`${s.table} ${s.cards}`}>
          <thead><tr><th>Migration</th><th>From</th><th>To</th><th>Stage</th><th className={s.n}>Records ready</th></tr></thead>
          <tbody>
            {state.rows.map((r) => (
              <tr key={r.id} className={s.rowClick} onClick={() => onOpen(r.id)}>
                <td><Link className={s.nameLink} href={paths.project(r.id)} onClick={(e) => e.stopPropagation()}>{r.name}</Link> <span className={s.ref}>{r.ref}</span></td>
                <td data-l="From">{sourceLabel(r.source_type)}</td>
                <td data-l="To">{TARGET_INFO[r.target_type].label}</td>
                <td>{pill(STAGE[r.stage].label, STAGE[r.stage].tone)}</td>
                <td className={s.n} data-l="Ready">{r.total > 0 ? `${num(r.ready)} of ${num(r.total)}` : "–"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default function MigrationList() {
  const router = useRouter();
  const [state, setState] = useState<ListState>({ status: "loading" });
  const [copy, setCopy] = useState(false);
  const copyBtn = useRef<HTMLSpanElement>(null);

  const load = useCallback(async () => {
    setState({ status: "loading" });
    try {
      setState({ status: "ready", rows: await api.projects() });
    } catch (e) {
      setState(needsUpdate(e) ? { status: "update" } : { status: "error", message: errorText(e) });
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const closeCopy = () => {
    setCopy(false);
    copyBtn.current?.querySelector<HTMLElement>("button")?.focus();
  };
  const usable = state.status === "ready";
  const empty = usable && state.rows.length === 0;

  return (
    <div className={s.page}>
      <div className={`bpm-page-header ${s.head}`}>
        <div className={s.headMain}><h1 className="bpm-page-header-title">Migration</h1></div>
        {usable ? (
          <div className={s.acts}>
            <span ref={copyBtn}><Button onClick={() => setCopy(true)}>Copy a company</Button></span>
            {/* The empty list carries the one primary button itself. */}
            {empty ? null : <Button variant="primary" href={paths.create}>New migration</Button>}
          </div>
        ) : null}
      </div>
      <div className={s.spacer} />
      <ListBody state={state} onRetry={() => void load()} onOpen={(id) => router.push(paths.project(id))} />
      {copy && usable ? <CopyPanel projects={state.rows} onClose={closeCopy} onCreated={(id) => router.push(paths.project(id))} /> : null}
    </div>
  );
}
