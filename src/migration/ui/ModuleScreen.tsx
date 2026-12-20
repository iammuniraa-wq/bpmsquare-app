"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, InfoTip, SidePanel } from "../host/ui";
import type { ModuleView, PrereqView, QuestionView, StepView } from "../modules/views";
import { errorText, modulesApi, needsUpdate } from "./api";
import StepPanel from "./StepPanel";
import { TIPS } from "./tips";
import { plural, pill } from "./words";
import s from "./migration.module.css";
import m from "./modules.module.css";

export const dotClass = (state: string): string => (state === "done" ? m.dot_done : state === "doing" ? m.dot_doing : state === "todo" ? m.dot_todo : "");

export function SourceButton({ q, onOpen }: { q: Pick<QuestionView, "source">; onOpen: () => void }) {
  const c = q.source;
  const text = c.kind === "none" ? "Not found" : c.text;
  return c.kind === "none" && !c.detail
    ? <span className={m.src} data-kind="none">{text}</span>
    : <button type="button" className={m.src} data-kind={c.kind} onClick={onOpen} aria-label={`Source: ${text}`}>{text}</button>;
}

export function Questions({ view, busy, onAnswer, onSource }: { view: ModuleView; busy: boolean; onAnswer: (key: string, value: string | null) => void; onSource: (q: QuestionView) => void }) {
  const open = view.questions.filter((q) => q.value === null).length;
  const sorted = [...view.questions].sort((a, b) => Number(a.value !== null) - Number(b.value !== null));
  return (
    <>
      <div className={m.dh}>
        <h2>{view.label} questions</h2><InfoTip label="Questions">{TIPS.moduleQuestions}</InfoTip>
        <div className={m.r}>{open ? pill(`${open} to answer`, "warn") : pill("All answered", "ok")}</div>
      </div>
      <div className={m.body}>
        <div>
          {sorted.map((q) => (
            <div key={q.key} className={m.q} data-open={q.value === null}>
              <div><b>{q.label}</b>{q.sub ? <InfoTip label={q.label}>{q.sub}</InfoTip> : null}</div>
              <div className={m.opts} role="group" aria-label={q.label}>
                {q.options.map((o) => <button key={o} type="button" aria-pressed={q.value === o} disabled={busy} onClick={() => onAnswer(q.key, o)}>{o}</button>)}
                <SourceButton q={q} onOpen={() => onSource(q)} />
              </div>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

function Prereqs({ id, view, onChange }: { id: string; view: ModuleView; onChange: (v: ModuleView) => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const rows = all ? view.prereqs : view.prereqs.filter((p) => !p.done).concat(view.prereqs.filter((p) => p.done).slice(0, all ? 99 : 0));
  const toggle = async (p: PrereqView, done: boolean) => {
    setBusy(p.id);
    try { onChange(await modulesApi.prereq(id, view.id, p.id, done)); } finally { setBusy(null); }
  };
  const shown = rows.length ? rows : [];
  return (
    <section className={s.card} aria-label={`Before ${view.label}`}>
      <div className={s.cardHead}>
        <h2>Before {view.label}</h2><InfoTip label={`Before ${view.label}`}>{TIPS.modulePrereqs}</InfoTip>
        <span className={`${s.muted} ${s.r}`} style={{ marginLeft: "auto" }}>{view.summary.prereqs_open ? `${view.summary.prereqs_open} to do` : "All done"}</span>
      </div>
      {shown.map((p) => (
        <div key={p.id} className={m.pre}>
          <label>
            <input type="checkbox" checked={p.done} disabled={busy === p.id || (p.kind === "object" && p.status !== "Not loaded here" && !p.done)} onChange={(e) => void toggle(p, e.target.checked)} />
            <span><b>{p.label}</b><small>{p.sub} · {p.status}</small></span>
          </label>
          {p.done_at ? <small>{p.done_at.slice(0, 10)}</small> : null}
        </div>
      ))}
      {view.prereqs.length > shown.length || all ? <div className={m.pre}><button type="button" className={s.link} onClick={() => setAll(!all)}>{all ? "Show open ones only" : `Show all ${view.prereqs.length}`}</button></div> : null}
    </section>
  );
}

export default function ModuleScreen({ id, module, onBack }: { id: string; module: string; onBack: () => void }) {
  const [view, setView] = useState<ModuleView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cur, setCur] = useState<string | null>(null);
  const [detail, setDetail] = useState(false);
  const [busy, setBusy] = useState(false);
  const [source, setSource] = useState<QuestionView | null>(null);
  const [ran, setRan] = useState(false);

  const reload = useCallback(async () => {
    try {
      const v = await modulesApi.module(id, module);
      setView(v);
      setCur((c) => c ?? (v.questions.some((q) => q.value === null) ? "q" : v.steps.find((x) => x.status.state !== "done" && x.status.state !== "off")?.id ?? "q"));
      setError(null);
    } catch (e) {
      setError(needsUpdate(e) ? "An update is needed before modules can be used." : errorText(e));
    }
  }, [id, module]);
  useEffect(() => { void reload(); }, [reload]);

  if (!view) {
    return (
      <div>
        <div className={`${s.head} bpm-page-header`}><div className={s.headMain}><button type="button" className={s.back} aria-label="Back to the modules" onClick={onBack}>←</button><h1 className="bpm-page-header-title">Module</h1></div></div>
        {error ? <div className={`${s.note} ${s.note_bad}`} role="alert"><span>{error}</span><div className={s.r}><Button size="sm" onClick={() => void reload()}>Try again</Button></div></div> : <div className={s.card} aria-busy="true"><div className={s.skeleton} role="status" aria-label="Loading"><i /><i /><i /></div></div>}
      </div>
    );
  }

  const answer = async (key: string, value: string | null) => {
    setBusy(true);
    try { setView(await modulesApi.answer(id, view.id, key, value)); setError(null); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const load = async () => {
    setBusy(true);
    try { await modulesApi.load(id, view.id); setRan(true); setError(null); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const step = view.steps.find((x) => x.id === cur) ?? view.steps[0];
  const groups = [...new Set(view.steps.map((x) => x.group))];
  const live = view.steps.filter((x) => x.status.state !== "off").length;
  const open = view.summary.open_questions;

  return (
    <div>
      <div className={`bpm-page-header ${s.head}`}>
        <div className={s.headMain}>
          <button type="button" className={s.back} aria-label="Back to the modules" onClick={onBack}>←</button>
          <h1 className="bpm-page-header-title" tabIndex={-1}>{view.label}</h1>
          <span className={s.ref}>Document section {view.frd}</span>
        </div>
        <div className={s.acts}>
          <Button variant="primary" loading={busy} disabled={!view.gate.ok || busy || !view.target_ok} onClick={() => void load()}>Load approved to D365 test</Button>
          <InfoTip label="Load approved">{TIPS.moduleLoad}</InfoTip>
          {!view.gate.ok ? <span className={s.why}>{view.gate.why}</span> : null}
        </div>
      </div>
      {view.target_note ? <div className={`${s.note} ${s.note_warn}`} role="status"><span>{view.target_note}</span></div> : null}
      {ran ? <div className={`${s.note} ${s.note_ok}`} role="status"><span>The test run has started. Follow it on the Runs tab.</span></div> : null}
      {error ? <div className={`${s.note} ${s.note_bad}`} role="alert"><span>{error}</span><div className={s.r}><Button size="sm" onClick={() => setError(null)}>Close</Button></div></div> : null}

      <section className={s.card} aria-label="Summary">
        <div className={m.kv} style={{ paddingTop: 16 }}>
          <div><small>Steps done</small><b>{view.summary.done} of {live}</b></div>
          <div><small>Questions open</small><b style={{ color: open ? "var(--amberink)" : "var(--greenink)" }}>{open}</b></div>
          <div><small>From the document</small><b>{plural(view.summary.from_doc, "answer")}</b></div>
          <div><small>From the data</small><b>{plural(view.summary.from_data, "answer")}</b></div>
        </div>
      </section>
      <Prereqs id={id} view={view} onChange={setView} />

      <div className={m.ptab} role="tablist" aria-label="Steps or the open step">
        <button type="button" role="tab" aria-selected={!detail} onClick={() => setDetail(false)}>Steps</button>
        <button type="button" role="tab" aria-selected={detail} onClick={() => setDetail(true)}>{step.label}</button>
      </div>
      <div className={m.lay} data-detail={detail}>
        <section className={`${s.card} ${m.stepcard}`} aria-label="Steps">
          <div className={s.cardHead}><h2>Steps</h2><span className={`${s.muted} ${s.r}`} style={{ marginLeft: "auto" }}>{live} of {view.steps.length} needed</span></div>
          {groups.map((g) => (
            <div key={g}>
              <div className={m.group}>{g}</div>
              {view.steps.filter((x) => x.group === g).map((x: StepView, i) => (
                <button key={x.id} type="button" className={m.st} aria-current={cur === x.id} data-off={x.status.state === "off"} onClick={() => { setCur(x.id); setDetail(true); }}>
                  <span className={`${m.dot} ${dotClass(x.status.state)}`} aria-hidden="true">{x.status.state === "done" ? "✓" : i + 1}</span>
                  <span><b>{x.label}</b><small>{x.status.label}</small></span>
                </button>
              ))}
            </div>
          ))}
        </section>
        <section className={`${s.card} ${m.detailcard}`} aria-label={step.label}>
          {step.kind === "questions"
            ? <Questions view={view} busy={busy} onAnswer={(k, v) => void answer(k, v)} onSource={setSource} />
            : <StepPanel id={id} module={view.id} step={step} access={view.access} onChanged={reload} onOpenQuestions={() => { setCur("q"); }} />}
        </section>
      </div>
      {source ? (
        <SidePanel title={source.label} subtitle={source.source.text} onClose={() => setSource(null)}>
          <div className={s.panel}>
            {source.source.detail ? <div className={m.quote}>{source.source.detail}</div> : null}
            {source.verified === false ? <div className={`${s.note} ${s.note_warn}`}><span>This quote was written by the AI from a PDF and could not be checked against the text here. Check it on the page.</span></div> : null}
            <InfoTip label="Source">{TIPS.moduleSource}</InfoTip>
          </div>
        </SidePanel>
      ) : null}
    </div>
  );
}

