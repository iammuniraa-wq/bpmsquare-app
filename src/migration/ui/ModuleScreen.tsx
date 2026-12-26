"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, InfoTip, Select, SidePanel, Tabs, useUrlTab, type TabDef } from "../host/ui";
import type { ModuleView, NotDoneItem, PrereqView, QuestionView, StepView, WhatGroup } from "../modules/views";
import { errorText, modulesApi, needsUpdate } from "./api";
import { CorrectionsTab, ExistsTab, PushTab } from "./ModuleTabs";
import StepPanel from "./StepPanel";
import { TIPS } from "./tips";
import { plural, pill } from "./words";
import s from "./migration.module.css";
import m from "./modules.module.css";

export const MODULE_TABS = ["setup", "what", "fix", "d365", "push"] as const;
export type ModuleTab = (typeof MODULE_TABS)[number];

export const dotClass = (state: string): string => (state === "done" ? m.dot_done : state === "doing" ? m.dot_doing : state === "todo" ? m.dot_todo : "");

/** The tabs, each with the one number that matters on it. */
export function moduleTabs(view: ModuleView): TabDef[] {
  const needed = view.what.groups.reduce((t, g) => t + g.rows.filter((r) => !r.off).length, 0);
  const done = view.what.groups.reduce((t, g) => t + g.rows.filter((r) => !r.off && r.status.state === "done").length, 0);
  return [
    { id: "setup", label: "Set-up", count: view.summary.open_questions },
    { id: "what", label: "What we set up", count: needed - done },
    { id: "fix", label: "Corrections", count: view.problems },
    { id: "d365", label: "In D365" },
    { id: "push", label: "Push" },
  ];
}

export function SourceButton({ q, onOpen }: { q: Pick<QuestionView, "source">; onOpen: () => void }) {
  const c = q.source;
  const text = c.kind === "none" ? "Not found" : c.text;
  return c.kind === "none" && !c.detail
    ? <span className={m.src} data-kind="none">{text}</span>
    : <button type="button" className={m.src} data-kind={c.kind} onClick={onOpen} aria-label={`Source: ${text}`}>{text}</button>;
}

/** The questions, under their headings. A group that is fully answered folds away. */
export function Questions({ view, busy, onAnswer, onSource }: { view: ModuleView; busy: boolean; onAnswer: (key: string, value: string | null) => void; onSource: (q: QuestionView) => void }) {
  const groups = [...new Set(view.questions.map((q) => q.group))];
  const [shut, setShut] = useState<Record<string, boolean>>({});
  return (
    <section className={s.card} aria-label="Questions">
      <div className={m.dh}>
        <h2>{view.label} questions</h2><InfoTip label="Questions">{TIPS.moduleQuestions}</InfoTip>
        <div className={m.r}>{view.summary.open_questions ? pill(`${view.summary.open_questions} to answer`, "warn") : pill("All answered", "ok")}</div>
      </div>
      {groups.map((g) => {
        const qs = view.questions.filter((q) => q.group === g);
        const open = qs.filter((q) => q.value === null).length;
        const isShut = shut[g] ?? (open === 0);
        return (
          <div key={g}>
            <button type="button" className={m.group} aria-expanded={!isShut} onClick={() => setShut({ ...shut, [g]: !isShut })} style={{ background: "none", border: 0, width: "100%", cursor: "pointer", minHeight: 44 }}>
              <span aria-hidden="true">{isShut ? "›" : "⌄"}</span>{g}<span style={{ marginLeft: "auto" }}>{open ? `${open} to answer` : "Answered"}</span>
            </button>
            {isShut ? null : (
              <div className={m.body} style={{ paddingTop: 0 }}>
                {qs.map((q) => (
                  <div key={q.key} className={m.q} data-open={q.value === null}>
                    <div><b>{q.label}</b>{q.sub ? <InfoTip label={q.label}>{q.sub}</InfoTip> : null}</div>
                    <div className={m.opts} role="group" aria-label={q.label}>
                      {q.options.map((o) => <button key={o} type="button" aria-pressed={q.value === o} disabled={busy} onClick={() => onAnswer(q.key, o)}>{o}</button>)}
                      <SourceButton q={q} onOpen={() => onSource(q)} />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </section>
  );
}

function Prereqs({ id, view, onChange }: { id: string; view: ModuleView; onChange: (v: ModuleView) => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const rows = all ? view.prereqs : view.prereqs.filter((p) => !p.done);
  const toggle = async (p: PrereqView, done: boolean) => {
    setBusy(p.id);
    try { onChange(await modulesApi.prereq(id, view.id, p.id, done)); } finally { setBusy(null); }
  };
  if (!view.prereqs.length) return null;
  return (
    <section className={s.card} aria-label={`Before ${view.label}`}>
      <div className={s.cardHead}>
        <h2>Before {view.label}</h2><InfoTip label={`Before ${view.label}`}>{TIPS.modulePrereqs}</InfoTip>
        <span className={`${s.muted} ${s.r}`} style={{ marginLeft: "auto" }}>{view.summary.prereqs_open ? `${view.summary.prereqs_open} to do` : "All done"}</span>
      </div>
      {rows.map((p) => (
        <div key={p.id} className={m.pre}>
          <label>
            <input type="checkbox" checked={p.done} disabled={busy === p.id || (p.kind === "object" && p.status !== "Not loaded here" && !p.done)} onChange={(e) => void toggle(p, e.target.checked)} />
            <span><b>{p.label}</b><small>{p.sub} · {p.status}</small></span>
          </label>
          {p.done_at ? <small>{p.done_at.slice(0, 10)}</small> : null}
        </div>
      ))}
      {view.prereqs.some((p) => p.done) ? <div className={m.pre}><button type="button" className={s.link} onClick={() => setAll(!all)}>{all ? "Show open ones only" : `Show all ${view.prereqs.length}`}</button></div> : null}
    </section>
  );
}

/** "What we set up": only what the cockpit loads, grouped by D365 menu path. Each item opens its step in a panel. */
export function WhatTab({ view, onOpen, onList, onMove }: { view: ModuleView; onOpen: (step: string) => void; onList: () => void; onMove?: (step: string, move: "as_is" | "change" | "skip") => void }) {
  const [shut, setShut] = useState<Record<string, boolean>>({});
  const nd = view.what.not_done;
  return (
    <div>
      <div className={m.sum}><b>What we set up</b><InfoTip label="What we set up">{TIPS.moduleWhat}</InfoTip></div>
      {view.what.groups.map((g: WhatGroup) => {
        const isShut = !!shut[g.path];
        const done = g.rows.filter((r) => !r.off && r.status.state === "done").length;
        const live = g.rows.filter((r) => !r.off).length;
        return (
          <section key={g.path} className={s.card} aria-label={g.path}>
            <button type="button" className={m.lvlHead} aria-expanded={!isShut} onClick={() => setShut({ ...shut, [g.path]: !isShut })} style={{ gridTemplateColumns: "minmax(0, 1fr) auto 24px" }}>
              <span><b>{g.path.replace(/^Accounts receivable > /, "")}</b></span>
              <span className={s.muted}>{done} of {live}</span>
              <span className={m.chev} data-open={!isShut} aria-hidden="true">›</span>
            </button>
            {isShut ? null : g.rows.map((r) => (
              <div key={r.id} className={m.inline} style={{ alignItems: "stretch" }}>
                <button type="button" className={m.st} style={{ gridTemplateColumns: "26px minmax(0, 1fr)", flex: 1 }} data-off={r.off || r.move === "skip"} disabled={!r.step} onClick={() => onOpen(r.step)}>
                  <span className={`${m.dot} ${dotClass(r.off ? "off" : r.status.state)}`} aria-hidden="true">{r.status.state === "done" && !r.off ? "✓" : ""}</span>
                  <span><b>{r.label}</b><small>{r.off ? "Switched off by your answer" : r.move === "shared" ? "Shared in D365, left where it is" : r.status.label}</small></span>
                </button>
                {r.move && r.move !== "shared" && !r.off && r.step && onMove ? (
                  <Select aria-label={`What the copy does with ${r.label}`} value={r.move} onChange={(e) => onMove(r.step, e.target.value as "as_is" | "change" | "skip")}>
                    <option value="as_is">Copy as it is</option><option value="change">Copy and change</option><option value="skip">Do not copy</option>
                  </Select>
                ) : null}
              </div>
            ))}
          </section>
        );
      })}
      {view.what.signoff.filter((x) => !view.what.groups.some((g) => g.rows.some((r) => r.step === x.id))).map((x) => (
        <section key={x.id} className={s.card} aria-label={x.label}>
          <button type="button" className={m.st} style={{ gridTemplateColumns: "26px minmax(0, 1fr)" }} onClick={() => onOpen(x.id)}>
            <span className={`${m.dot} ${dotClass(x.status.state)}`} aria-hidden="true">{x.status.state === "done" ? "✓" : ""}</span>
            <span><b>{x.label}</b><small>{x.status.label}</small></span>
          </button>
        </section>
      ))}
      <div className={m.sum}>
        <span className={s.muted}>Not done here: {plural(nd.manual, "item")} set by hand in D365, {nd.notUsed} not used, {nd.otherModule + nd.other} elsewhere.</span>
        <button type="button" className={s.link} onClick={onList}>Show list</button>
      </div>
    </div>
  );
}

const NOT_DONE_TITLE: Record<NotDoneItem["kind"], string> = { manual: "Set by hand in D365", notUsed: "Not used", otherModule: "Part of another module", other: "Same records or daily work" };

function NotDonePanel({ view, id, onClose, onChanged }: { view: ModuleView; id: string; onClose: () => void; onChanged: () => Promise<void> }) {
  const [busy, setBusy] = useState<string | null>(null);
  const tick = async (i: NotDoneItem, done: boolean) => {
    if (!i.step || !i.tick) return;
    setBusy(i.id);
    try { await modulesApi.tick(id, view.id, i.step, i.tick, done); await onChanged(); } finally { setBusy(null); }
  };
  return (
    <SidePanel title="Not done here" subtitle={view.label} onClose={onClose}>
      <div className={s.panel}>
        {(Object.keys(NOT_DONE_TITLE) as NotDoneItem["kind"][]).map((k) => {
          const list = view.what.not_done.items.filter((i) => i.kind === k);
          if (!list.length) return null;
          return (
            <div key={k}>
              <div className={m.group}>{NOT_DONE_TITLE[k]} · {list.length}</div>
              {list.map((i) => (
                <div key={i.id} className={m.lvlRow}>
                  <span className={m.what}><b>{i.label}</b><small>{i.path}{i.note && k !== "manual" ? ` · ${i.note}` : ""}</small></span>
                  {k === "manual" ? <label className={m.inline}><input type="checkbox" checked={!!i.ticked} disabled={busy === i.id} onChange={(e) => void tick(i, e.target.checked)} />Done in D365</label> : null}
                </div>
              ))}
            </div>
          );
        })}
      </div>
    </SidePanel>
  );
}

export default function ModuleScreen({ id, module, onBack }: { id: string; module: string; onBack: () => void }) {
  const [view, setView] = useState<ModuleView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useUrlTab(MODULE_TABS, "tab", "setup");
  const [panel, setPanel] = useState<{ kind: "step"; step: string } | { kind: "list" } | null>(null);
  const [busy, setBusy] = useState(false);
  const [source, setSource] = useState<QuestionView | null>(null);

  const reload = useCallback(async () => {
    try {
      setView(await modulesApi.module(id, module));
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
  const open = (step: string) => setPanel({ kind: "step", step });
  const step: StepView | undefined = panel?.kind === "step" ? view.steps.find((x) => x.id === panel.step) : undefined;

  return (
    <div>
      <div className={s.headMain} style={{ margin: "2px 0 8px" }}>
        <button type="button" className={s.back} aria-label="Back to the modules" onClick={onBack}>←</button>
        <h2 tabIndex={-1} style={{ margin: 0, fontSize: 20 }}>{view.label}</h2>
        {view.frd ? <span className={s.ref}>Document section {view.frd}</span> : null}
      </div>
      {view.target_note ? <div className={`${s.note} ${s.note_warn}`} role="status"><span>{view.target_note}</span></div> : null}
      {error ? <div className={`${s.note} ${s.note_bad}`} role="alert"><span>{error}</span><div className={s.r}><Button size="sm" onClick={() => setError(null)}>Close</Button></div></div> : null}
      <Tabs tabs={moduleTabs(view)} value={tab} onChange={setTab} label={`${view.label} parts`} />
      <div role="tabpanel" aria-label={moduleTabs(view).find((t) => t.id === tab)?.label} style={{ marginTop: 12 }}>
        {tab === "setup" ? (
          <>
            <Prereqs id={id} view={view} onChange={setView} />
            <Questions view={view} busy={busy} onAnswer={(k, v) => void answer(k, v)} onSource={setSource} />
          </>
        ) : null}
        {tab === "what" ? <WhatTab view={view} onOpen={open} onList={() => setPanel({ kind: "list" })} onMove={view.copy ? (st, mv) => { void modulesApi.move(id, view.id, st, mv).then(reload).catch((e) => setError(errorText(e))); } : undefined} /> : null}
        {tab === "fix" ? <CorrectionsTab id={id} module={view.id} onChanged={reload} /> : null}
        {tab === "d365" ? <ExistsTab id={id} module={view.id} /> : null}
        {tab === "push" ? <PushTab id={id} module={view.id} onChanged={reload} onOpenStep={open} /> : null}
      </div>
      {step ? (
        <SidePanel title={step.label} subtitle={view.label} onClose={() => setPanel(null)}>
          <StepPanel id={id} module={view.id} step={step} access={view.access} onChanged={reload} onOpenQuestions={() => { setPanel(null); setTab("setup"); }} />
        </SidePanel>
      ) : null}
      {panel?.kind === "list" ? <NotDonePanel view={view} id={id} onClose={() => setPanel(null)} onChanged={reload} /> : null}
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
