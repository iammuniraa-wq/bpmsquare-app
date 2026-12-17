"use client";

import { useState } from "react";
import type { ProjectView } from "../contract";
import { TARGET_INFO } from "../contract";
import { Button, InfoTip, SidePanel } from "../host/ui";
import { num, recordTotals, sourceLabel } from "./words";
import { TIPS } from "./tips";
import s from "./migration.module.css";

/** What the final load will do, in the words the panel shows. */
export function finalFacts(view: ProjectView): { from: string; into: string; address: string | null; companies: string[]; records: number; ready: boolean } {
  const live = view.systems.find((x) => x.role === "target_live") ?? null;
  const companies = [...new Set(view.companies.filter((c) => c.mode !== "skip" && c.new_code).map((c) => c.new_code))];
  return {
    from: sourceLabel(view.project.source_type),
    into: `${TARGET_INFO[view.project.target_type].label}, production`,
    address: live?.config.url ?? null,
    companies,
    records: recordTotals(view).total,
    ready: live?.status === "ok",
  };
}

/** The final load asks first: what goes where, once. Without a tested production system it only offers to connect it. */
export default function FinalPanel({ view, busy, error, onClose, onConnect, onStart }: {
  view: ProjectView; busy: boolean; error?: string | null; onClose: () => void; onConnect: () => void; onStart: () => void;
}) {
  const facts = finalFacts(view);
  const [sure, setSure] = useState(false);
  return (
    <SidePanel
      title="Load into production"
      subtitle={<>One time, at go-live<InfoTip label="Load into production">{TIPS.final}</InfoTip></>}
      onClose={onClose}
      footer={facts.ready
        ? <Button variant="primary" loading={busy} disabled={!sure} onClick={onStart}>Load into production</Button>
        : <Button variant="primary" onClick={onConnect}>Connect production</Button>}
    >
      <div className={s.panel}>
        {facts.ready ? null : <div className={`${s.note} ${s.note_warn}`} role="alert"><span><b>Production is not connected yet.</b> Connect and test it first.</span></div>}
        <dl className={s.facts}>
          <div><dt>From</dt><dd>{facts.from}</dd></div>
          <div><dt>Into</dt><dd>{facts.into}{facts.address ? <small className={s.mono}>{facts.address}</small> : null}</dd></div>
          <div><dt>Companies</dt><dd>{facts.companies.length ? facts.companies.join(", ") : "–"}</dd></div>
          <div><dt>Records</dt><dd>{num(facts.records)}<small>Journals arrive unposted; your accountant posts them.</small></dd></div>
        </dl>
        {facts.ready && view.project.access === "bridge" ? (
          <div className={`${s.note} ${s.note_warn}`}><span>Nobody should work in the old system while the final load reads it.</span></div>
        ) : null}
        {facts.ready ? (
          <label className={s.ck}><input type="checkbox" checked={sure} onChange={() => setSure(!sure)} />This is the production system, and the load happens once</label>
        ) : null}
        {error ? <div className={`${s.note} ${s.note_bad}`} role="alert"><span>{error}</span></div> : null}
      </div>
    </SidePanel>
  );
}
