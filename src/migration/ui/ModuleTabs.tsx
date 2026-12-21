"use client";

import { useCallback, useEffect, useState } from "react";
import type { ObjectId } from "../contract";
import { Button, InfoTip, Input, Select } from "../host/ui";
import { KIND_LABEL } from "../modules/corrections";
import { PUSH_GROUPS, type PushGroup, type PushItem } from "../modules/push";
import type { CorrectionStep, CorrectionsView, ExistsView, PushView } from "../modules/views";
import { errorText, modulesApi, paths } from "./api";
import { TIPS } from "./tips";
import { pill, plural, type Tone } from "./words";
import s from "./migration.module.css";
import m from "./modules.module.css";

const Note = ({ text, onClose }: { text: string; onClose: () => void }) => (
  <div className={`${s.note} ${s.note_bad}`} role="alert" style={{ margin: "0 18px 12px" }}><span>{text}</span><div className={s.r}><Button size="sm" onClick={onClose}>Close</Button></div></div>
);
const Loading = () => <div className={s.card} aria-busy="true"><div className={s.skeleton} role="status" aria-label="Loading"><i /><i /><i /></div></div>;

// ---- Corrections ------------------------------------------------------------------------------------------------------------------------

export function Correction({ id, module, step, onFixed }: { id: string; module: string; step: CorrectionStep; onFixed: (v: CorrectionsView) => void }) {
  const [field, setField] = useState("");
  const [kind, setKind] = useState("");
  const [value, setValue] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const shown = step.issues.filter((i) => (!field || i.field === field) && (!kind || i.kind === kind));
  const fix = async (key: string, body: { field: string; to: string; row?: number; from?: string }) => {
    setBusy(key);
    try { onFixed(await modulesApi.fix(id, module, step.id, body)); setError(null); } catch (e) { setError(errorText(e)); } finally { setBusy(null); }
  };
  return (
    <section className={s.card} aria-label={step.label}>
      <div className={s.cardHead}>
        <h2>{step.label}</h2>{pill(plural(step.problems, "row"), "bad")}
        <span style={{ marginLeft: "auto", display: "flex", gap: 8, flexWrap: "wrap" }}>
          <Select aria-label="Field" value={field} onChange={(e) => setField(e.target.value)}><option value="">All fields</option>{step.fields.map((f) => <option key={f.name} value={f.name}>{f.label}</option>)}</Select>
          <Select aria-label="Problem" value={kind} onChange={(e) => setKind(e.target.value)}><option value="">All problems</option>{step.kinds.map((k) => <option key={k.kind} value={k.kind}>{KIND_LABEL[k.kind]} ({k.rows})</option>)}</Select>
        </span>
      </div>
      {step.shared_warning ? <div className={`${s.note} ${s.note_warn}`} role="status" style={{ margin: "0 18px 12px" }}><span>{step.shared_warning}</span></div> : null}
      {error ? <Note text={error} onClose={() => setError(null)} /> : null}
      {shown.map((i) => {
        const key = `${i.row}:${i.field}`;
        const to = value[key] ?? i.value;
        return (
          <div key={key} className={m.lvlRow}>
            <span className={m.what}><b>Line {i.line} · {i.label}</b><small>{i.message}</small></span>
            {i.fixable ? (
              <span className={m.inline}>
                <Input aria-label={`New value for ${i.label}, line ${i.line}`} value={to} onChange={(e) => setValue({ ...value, [key]: e.target.value })} style={{ maxWidth: 200 }} />
                <Button size="sm" loading={busy === key} disabled={!!busy} onClick={() => void fix(key, { field: i.field, to, row: i.row })}>Fix this row</Button>
                {i.kind !== "empty" && i.kind !== "duplicate" && i.value ? <Button size="sm" loading={busy === `${key}*`} disabled={!!busy} onClick={() => void fix(`${key}*`, { field: i.field, to, from: i.value })}>Fix all alike</Button> : null}
              </span>
            ) : <small className={s.muted}>Change the mapping</small>}
          </div>
        );
      })}
      {!shown.length ? <div className={m.lvlRow}><small>Nothing for this choice.</small></div> : null}
      {step.more ? <div className={m.lvlRow}><small>{plural(step.more, "more problem")} not shown. Fix these first.</small></div> : null}
    </section>
  );
}

export function CorrectionsTab({ id, module, onChanged }: { id: string; module: string; onChanged: () => Promise<void> }) {
  const [view, setView] = useState<CorrectionsView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [step, setStep] = useState("");
  const load = useCallback(async () => {
    try { setView(await modulesApi.corrections(id, module)); setError(null); } catch (e) { setError(errorText(e)); }
  }, [id, module]);
  useEffect(() => { void load(); }, [load]);
  if (!view) return error ? <Note text={error} onClose={() => setError(null)} /> : <Loading />;
  const list = view.steps.filter((x) => !step || x.id === step);
  if (!view.steps.length) return <div className={s.card}><div className={s.empty} role="status"><b>Nothing to correct</b>No row of this module would be refused by D365.</div></div>;
  return (
    <div>
      <div className={m.sum}>
        <b>Corrections</b><InfoTip label="Corrections">{TIPS.moduleFix}</InfoTip>
        <Select aria-label="Step" value={step} onChange={(e) => setStep(e.target.value)} style={{ marginLeft: "auto" }}><option value="">All steps</option>{view.steps.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</Select>
      </div>
      {list.map((x) => x.kind === "object" ? (
        <section key={x.id} className={s.card} aria-label={x.label}>
          <div className={s.cardHead}><h2>{x.label}</h2>{pill(plural(x.problems, "record"), "bad")}</div>
          <div className={m.lvlRow}><small>These records are corrected on their own screen.</small><Button size="sm" href={paths.object(id, x.object as ObjectId)}>Open the records</Button></div>
        </section>
      ) : <Correction key={x.id} id={id} module={module} step={x} onFixed={(v) => { setView(v); void onChanged(); }} />)}
    </div>
  );
}

// ---- In D365 ----------------------------------------------------------------------------------------------------------------------------

const EXISTS: Record<string, { label: string; tone: Tone }> = { already: { label: "Already in D365", tone: "ok" }, differs: { label: "Differs", tone: "warn" }, new: { label: "New", tone: "info" } };

export function ExistsTab({ id, module }: { id: string; module: string }) {
  const [view, setView] = useState<ExistsView | null>(null);
  const [company, setCompany] = useState<string>("");
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const read = async (c?: string) => {
    setBusy(true);
    try { setView(await modulesApi.exists(id, module, c ?? (company || null))); setError(null); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <div>
      <div className={m.sum}>
        <b>In D365</b><InfoTip label="In D365">{TIPS.moduleExists}</InfoTip>
        <span style={{ marginLeft: "auto", display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          {view && view.companies.length > 1 ? (
            <Select aria-label="Company" value={company || view.company || ""} onChange={(e) => { setCompany(e.target.value); void read(e.target.value); }}>{view.companies.map((c) => <option key={c} value={c}>{c}</option>)}</Select>
          ) : null}
          <Button size="sm" loading={busy} disabled={busy} onClick={() => void read()}>{view ? "Read again" : "Read D365"}</Button>
        </span>
      </div>
      {error ? <Note text={error} onClose={() => setError(null)} /> : null}
      {!view ? <div className={s.card}><div className={s.empty}><b>Not read yet</b>Read D365 to see what is already there.</div></div> : view.steps.filter((x) => x.state !== "nofile").map((x) => (
        <section key={x.id} className={s.card} aria-label={x.label}>
          <div className={s.cardHead}>
            <h2>{x.label}</h2>
            {x.state === "read" && x.summary ? <span className={m.inline}>{pill(`${x.summary.in_file} in file`, "neutral")}{pill(`${x.summary.already} already`, "ok")}{pill(`${x.summary.new} new`, "info")}{x.summary.differs ? pill(`${x.summary.differs} differ`, "warn") : null}</span> : null}
            {x.state === "unreadable" ? pill("Not compared", "neutral") : null}
          </div>
          {x.note ? <div className={m.lvlRow}><small>{x.note}</small></div> : null}
          {x.rows.filter((r) => open[x.id] || r.state === "differs").map((r) => (
            <div key={r.key} className={m.lvlRow}>
              <span className={m.what}><b>{r.key}</b>{r.differs.length ? <small>Differs in {r.differs.join(", ")}</small> : null}</span>
              {pill(EXISTS[r.state].label, EXISTS[r.state].tone)}
            </div>
          ))}
          {x.rows.some((r) => r.state !== "differs") ? <div className={m.lvlRow}><button type="button" className={s.link} aria-expanded={!!open[x.id]} onClick={() => setOpen({ ...open, [x.id]: !open[x.id] })}>{open[x.id] ? "Hide the list" : "Show the list"}</button></div> : null}
          {x.more && open[x.id] ? <div className={m.lvlRow}><small>{plural(x.more, "more row")} not shown.</small></div> : null}
        </section>
      ))}
      {view && view.steps.some((x) => x.state === "nofile") ? <div className={m.sum}><span className={s.muted}>{plural(view.steps.filter((x) => x.state === "nofile").length, "item")} without a file yet.</span></div> : null}
    </div>
  );
}

// ---- Push -------------------------------------------------------------------------------------------------------------------------------

const ITEM: Record<PushItem["state"], { label: string; tone: Tone }> = { waits: { label: "Waits", tone: "neutral" }, ready: { label: "Ready", tone: "info" }, running: { label: "Running", tone: "info" }, done: { label: "Done", tone: "ok" }, failed: { label: "Failed", tone: "bad" } };
const HOW: Record<PushItem["how"], string> = { run: "Test run", package: "Sent to D365", download: "File for Data management", signoff: "Sign-off" };

export function PushTab({ id, module, onChanged, onOpenStep }: { id: string; module: string; onChanged: () => Promise<void>; onOpenStep: (step: string) => void }) {
  const [view, setView] = useState<PushView | null>(null);
  const [company, setCompany] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const load = useCallback(async (c?: string | null) => {
    try { setView(await modulesApi.push(id, module, c ?? company)); setError(null); } catch (e) { setError(errorText(e)); }
  }, [id, module, company]);
  useEffect(() => { void load(); }, [load]);
  // A running push is followed until D365 is done with it.
  useEffect(() => {
    if (!view?.items.some((i) => i.state === "running")) return;
    const t = window.setTimeout(() => void load(), 4000);
    return () => window.clearTimeout(t);
  }, [view, load]);
  if (!view) return error ? <Note text={error} onClose={() => setError(null)} /> : <Loading />;

  const push = async () => {
    setBusy("push");
    setNote(null);
    try {
      const r = await modulesApi.pushNext(id, module, view.company);
      setView(r.view);
      if (r.did.how === "signoff") onOpenStep(r.did.step);
      else if (r.did.how === "download") setNote(`${r.did.label}: download the file, import it in Data management, then press "Mark as imported".`);
      else setNote(r.did.how === "run" ? `${r.did.label}: the test run has started.` : `${r.did.label}: sent to D365.`);
      setError(null);
      await onChanged();
    } catch (e) { setError(errorText(e)); } finally { setBusy(null); }
  };
  const mark = async (step: string, done: boolean) => {
    setBusy(step);
    try { setView(await modulesApi.markPushed(id, module, step, done, view.company)); setError(null); await onChanged(); } catch (e) { setError(errorText(e)); } finally { setBusy(null); }
  };
  const groups = (["A", "B", "C", "D"] as PushGroup[]).map((g) => ({ g, items: view.items.filter((i) => i.group === g) })).filter((x) => x.items.length);
  const next = view.next;
  return (
    <div>
      <div className={m.sum}>
        <b>Push</b><InfoTip label="Push">{TIPS.modulePush}</InfoTip>
        <span style={{ marginLeft: "auto", display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          {view.companies.length > 1 ? <Select aria-label="Company" value={view.company ?? ""} onChange={(e) => { setCompany(e.target.value); void load(e.target.value); }}>{view.companies.map((c) => <option key={c} value={c}>{c}</option>)}</Select> : null}
          {view.lock ? <span className={s.why}>{view.lock}</span> : null}
          <Button variant="primary" loading={busy === "push"} disabled={!!view.lock || !next || next.state === "waits" || !!busy} onClick={() => void push()}>{next ? `Push next: ${next.label}` : "Everything is pushed"}</Button>
        </span>
      </div>
      {note ? <div className={`${s.note} ${s.note_ok}`} role="status" style={{ margin: "0 18px 12px" }}><span>{note}</span></div> : null}
      {error ? <Note text={error} onClose={() => setError(null)} /> : null}
      {groups.map(({ g, items }) => (
        <section key={g} className={s.card} aria-label={PUSH_GROUPS[g]}>
          <div className={s.cardHead}><h2>{g} · {PUSH_GROUPS[g]}</h2><span className={`${s.muted} ${s.r}`} style={{ marginLeft: "auto" }}>{items.filter((i) => i.state === "done").length} of {items.length} done</span></div>
          {items.map((i) => (
            <div key={i.step} className={m.lvlRow} aria-current={next?.step === i.step}>
              <span className={m.what}><b>{i.part ? `${i.part} · ` : ""}{i.label}</b><small>{HOW[i.how]}{i.why && i.state !== "done" ? ` · ${i.why}` : ""}</small></span>
              <span className={m.inline}>
                {pill(ITEM[i.state].label, ITEM[i.state].tone)}
                {i.how === "download" && i.state !== "waits" ? (
                  <>
                    <Button size="sm" href={modulesApi.dataUrl(id, module, i.step)} download>Download</Button>
                    <Button size="sm" loading={busy === i.step} disabled={!!busy} onClick={() => void mark(i.step, i.state !== "done")}>{i.state === "done" ? "Not imported" : "Mark as imported"}</Button>
                  </>
                ) : null}
                {i.how === "signoff" ? <Button size="sm" onClick={() => onOpenStep(i.step)}>Open</Button> : null}
              </span>
            </div>
          ))}
        </section>
      ))}
      {!groups.length ? <div className={s.card}><div className={s.empty}><b>Nothing to push</b>This module has no steps that load data.</div></div> : null}
    </div>
  );
}
