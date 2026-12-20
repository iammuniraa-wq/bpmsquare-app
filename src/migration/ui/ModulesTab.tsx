"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button, InfoTip, Select } from "../host/ui";
import type { Intake, ModuleCard, ModulesView } from "../modules/views";
import { errorText, modulesApi, needsUpdate, type TabProps } from "./api";
import ModuleScreen from "./ModuleScreen";
import { TIPS } from "./tips";
import { num, pill, plural, type Tone } from "./words";
import s from "./migration.module.css";
import m from "./modules.module.css";

/** The host refuses a request body above 4.5 MB, so a file is sent on its own and must fit. */
export const MAX_SEND = 4.4 * 1024 * 1024;
const FEW = 4;

export const CARD_STATE: Record<ModuleCard["state"], { label: string; tone: Tone }> = {
  planned: { label: "Not built yet", tone: "neutral" },
  not_started: { label: "Not started", tone: "neutral" },
  in_progress: { label: "In progress", tone: "info" },
  ready: { label: "Ready to load", tone: "ok" },
  done: { label: "Done", tone: "ok" },
};

export const kindLabel = (f: { kind: string; step_label: string | null }): string => (f.kind === "requirements" ? "Requirements document" : f.step_label ? `Feeds ${f.step_label}` : "Not placed yet");

export function tooBig(file: { size: number; name: string }): string | null {
  return file.size > MAX_SEND ? `${file.name} is larger than 4.4 MB and cannot be sent. Send the files of a zip one by one, or save only the finance sections of a document.` : null;
}

export function ModuleGrid({ cards, onOpen }: { cards: ModuleCard[]; onOpen: (id: string) => void }) {
  return (
    <div className={m.grid}>
      {cards.map((c) => {
        const st = CARD_STATE[c.state];
        return (
          <button key={c.id} type="button" className={m.mod} disabled={!c.available} onClick={() => onOpen(c.id)} aria-label={`${c.label}, ${st.label}`}>
            <span className={m.row}><b>{c.label}</b>{pill(st.label, st.tone)}</span>
            <small>{c.section ? `Document section ${c.section}` : `Usually section ${c.frd}`}{c.available ? ` · ${plural(c.steps, "step")}` : ""}</small>
            {c.available ? (
              <>
                <div className={m.segs} aria-hidden="true">{Array.from({ length: Math.min(c.steps, 20) }, (_, i) => <i key={i} className={i < c.done ? m.d : undefined} />)}</div>
                <small>{c.open_questions ? `${plural(c.open_questions, "question")} to answer` : "All questions answered"}{c.from_doc + c.from_data ? ` · ${plural(c.from_doc + c.from_data, "answer")} found` : ""}</small>
              </>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

export default function ModulesTab({ id }: TabProps) {
  const [data, setData] = useState<ModulesView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [update, setUpdate] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const [results, setResults] = useState<{ intake: Intake; file: File | null }[]>([]);
  const [pick, setPick] = useState<Record<string, string>>({});
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const reload = useCallback(async () => {
    try {
      setData(await modulesApi.list(id));
      setError(null);
    } catch (e) {
      if (needsUpdate(e)) setUpdate(true);
      else setError(errorText(e));
    }
  }, [id]);
  useEffect(() => { void reload(); }, [reload]);

  const send = useCallback(async (files: File[], place?: string) => {
    setError(null);
    for (const f of files) {
      const big = tooBig(f);
      if (big) { setResults((r) => [...r, { intake: { name: f.name, kind: "other", placed: null, rows: 0, answers: 0, refused: 0, note: big, choices: [] }, file: null }]); continue; }
      setBusy(f.name);
      try {
        const { results: got } = await modulesApi.drop(id, f, place);
        setResults((r) => [...r.filter((x) => !got.some((g) => g.name === x.intake.name)), ...got.map((g) => ({ intake: g, file: g.placed || g.kind !== "data" ? null : f }))]);
      } catch (e) {
        if (needsUpdate(e)) setUpdate(true);
        else setError(errorText(e));
      }
    }
    setBusy(null);
    await reload();
  }, [id, reload]);

  if (update) {
    return <div className={s.card}><div className={s.empty} role="status"><b>An update is needed</b>Modules open here as soon as your administrator has finished the update.<span className={s.emptyAct}><Button onClick={() => { setUpdate(false); void reload(); }}>Check again</Button></span></div></div>;
  }
  if (open) return <ModuleScreen id={id} module={open} onBack={() => { setOpen(null); void reload(); }} />;
  if (!data) {
    return error
      ? <div className={`${s.note} ${s.note_bad}`} role="alert"><span>{error}</span><div className={s.r}><Button size="sm" onClick={() => void reload()}>Try again</Button></div></div>
      : <div className={s.card} aria-busy="true"><div className={s.skeleton} role="status" aria-label="Loading"><i /><i /><i /></div></div>;
  }
  const files = all ? data.files : data.files.slice(0, FEW);
  const open_ = data.modules.filter((c) => c.available).length;
  return (
    <div>
      {error ? <div className={`${s.note} ${s.note_bad}`} role="alert"><span>{error}</span><div className={s.r}><Button size="sm" onClick={() => setError(null)}>Close</Button></div></div> : null}
      <section className={s.card} aria-label="Files">
        <div className={s.cardHead}><h2>Requirements and data</h2><InfoTip label="Requirements and data">{TIPS.modulesDrop}</InfoTip></div>
        <div
          className={m.drop} data-over={over}
          onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); void send([...e.dataTransfer.files]); }}
        >
          <div className={m.glyph} aria-hidden="true">PDF</div>
          <div>
            <b>{busy ? `Reading ${busy}…` : "Drop files here"}</b>
            <span className={s.muted}>The client's document, exports, or a zip of them</span>
          </div>
          <Button variant="primary" loading={!!busy} disabled={!!busy} onClick={() => input.current?.click()}>Choose files</Button>
          <input ref={input} type="file" multiple hidden accept=".pdf,.docx,.xlsx,.xlsm,.csv,.tsv,.txt,.zip" aria-label="Choose files" onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ""; void send(f); }} />
        </div>
        {results.map(({ intake, file }) => (
          <div key={intake.name} className={m.fileRow} role="status">
            <div>
              <b>{intake.name}</b>
              <small>
                {intake.placed ? `Placed on ${intake.placed.label} · ${plural(intake.rows, "row")}` : intake.kind === "requirements" ? `${plural(intake.answers, "answer")} taken${intake.refused ? `, ${plural(intake.refused, "answer")} left out for want of a quote` : ""}` : intake.note ?? "Not placed"}
                {intake.placed && intake.answers ? ` · ${plural(intake.answers, "answer")} found in the data` : ""}
                {intake.placed && intake.note ? ` · ${intake.note}` : ""}
              </small>
            </div>
            {intake.choices.length && file ? (
              <div className={m.inline}>
                <Select aria-label={`Step for ${intake.name}`} value={pick[intake.name] ?? ""} onChange={(e) => setPick((x) => ({ ...x, [intake.name]: e.target.value }))}>
                  <option value="">Choose the step</option>
                  {intake.choices.map((c) => <option key={`${c.module}:${c.step}`} value={`${c.module}:${c.step}`}>{c.label}</option>)}
                </Select>
                <Button size="sm" disabled={!pick[intake.name] || !!busy} onClick={() => void send([file], pick[intake.name])}>Place</Button>
              </div>
            ) : null}
          </div>
        ))}
        {data.files.length ? (
          <>
            {files.map((f) => (
              <div key={f.id} className={m.fileRow}>
                <div><b>{f.name}</b><small>{kindLabel(f)}{f.kind === "data" ? ` · ${plural(f.rows, "row")}, ${plural(f.columns, "column")}` : f.summary.pages ? ` · ${f.summary.pages} pages` : ""}{f.kind === "requirements" ? ` · ${plural(f.summary.taken ?? 0, "answer")} taken` : ""}</small></div>
                <Button size="sm" onClick={() => void modulesApi.removeFile(id, f.id).then(reload).catch((e) => setError(errorText(e)))}>Remove</Button>
              </div>
            ))}
            {data.files.length > FEW ? <div className={m.fileRow}><button type="button" className={s.link} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${data.files.length} files`}</button><span /></div> : null}
          </>
        ) : null}
      </section>
      <section className={s.card} aria-label="Modules">
        <div className={s.cardHead}><h2>Modules</h2><InfoTip label="Modules">{TIPS.modulesOrder}</InfoTip><span className={`${s.muted} ${s.r}`} style={{ marginLeft: "auto" }}>{num(open_)} of {num(data.modules.length)} built</span></div>
        <ModuleGrid cards={data.modules} onOpen={setOpen} />
      </section>
    </div>
  );
}

