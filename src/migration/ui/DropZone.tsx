"use client";

import { useRef, useState } from "react";
import { Button, InfoTip, Select } from "../host/ui";
import type { Intake, ModulesView } from "../modules/views";
import { errorText, modulesApi, needsUpdate } from "./api";
import { TIPS } from "./tips";
import { LinkField } from "./InputControl";
import { plural } from "./words";
import s from "./migration.module.css";
import m from "./modules.module.css";

/** The host refuses a request body above 4.5 MB, so a file above this goes to storage first (modulesApi.dropLarge). */
export const MAX_SEND = 4.4 * 1024 * 1024;
export const MAX_FILE = 25 * 1024 * 1024;
const FEW = 4;

export const kindLabel = (f: { kind: string; step_label: string | null }): string => (f.kind === "requirements" ? "Requirements document" : f.step_label ? `Feeds ${f.step_label}` : "Not placed yet");

export const needsStorage = (file: { size: number }): boolean => file.size > MAX_SEND;
export function tooBig(file: { size: number; name: string }): string | null {
  return file.size > MAX_FILE ? `${file.name} is larger than 25 MB. Save only the finance sections of a document, or send the files of a zip one by one.` : null;
}

type Row = { key: string; name: string; text: string; choices: Intake["choices"]; file: File | null; fileId: string | null; again?: boolean; changed?: boolean };

/** One line per file: what it is and where it went. A file the server could not place carries its choice of step until it is placed. */
export function fileRows(data: ModulesView | null, results: { intake: Intake; file: File | null }[]): Row[] {
  const out: Row[] = [];
  const seen = new Set<string>();
  for (const { intake, file } of results) {
    const stored = data?.files.some((f) => f.name === intake.name);
    // A transient result is shown only while it still needs an action or the file was refused (nothing is stored for it).
    if (stored && !intake.choices.length && !intake.changed) continue;
    seen.add(intake.name);
    out.push({ key: `t:${intake.name}`, name: intake.name, text: intake.note ?? "Not placed", choices: intake.choices, file, fileId: data?.files.find((f) => f.name === intake.name)?.id ?? null, changed: intake.changed });
  }
  for (const f of data?.files ?? []) {
    if (seen.has(f.name)) continue;
    const detail = f.kind === "data" ? ` · ${plural(f.rows, "row")}, ${plural(f.columns, "column")}` : f.summary.pages ? ` · ${f.summary.pages} pages` : "";
    const taken = f.kind === "requirements" ? ` · ${plural(f.summary.taken ?? 0, "answer")} taken${f.summary.refused ? ` · ${f.summary.refused} refused` : ""}` : "";
    out.push({ key: f.id, name: f.name, text: `${kindLabel(f)}${detail}${taken}`, choices: [], file: null, fileId: f.id, again: (!!f.stored && !!data?.ai) || !!f.linked });
  }
  return out;
}

export default function DropZone({ id, data, onChanged, onUpdate, bare }: { id: string; data: ModulesView | null; onChanged: () => Promise<void>; onUpdate: () => void; /** Without its own card and heading, inside a card that has them. */ bare?: boolean }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<{ intake: Intake; file: File | null }[]>([]);
  const [pick, setPick] = useState<Record<string, string>>({});
  const [all, setAll] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const send = async (files: File[], place?: string) => {
    setError(null);
    for (const f of files) {
      const big = tooBig(f);
      if (big) { setResults((r) => [...r, { intake: { name: f.name, kind: "other", placed: null, rows: 0, answers: 0, refused: 0, note: big, choices: [] }, file: null }]); continue; }
      setBusy(f.name);
      try {
        const { results: got } = needsStorage(f) ? await modulesApi.dropLarge(id, f, place) : await modulesApi.drop(id, f, place);
        setResults((r) => [...r.filter((x) => !got.some((g) => g.name === x.intake.name)), ...got.map((g) => ({ intake: g, file: g.placed || g.kind !== "data" ? null : f }))]);
      } catch (e) {
        if (needsUpdate(e)) onUpdate();
        else setError(errorText(e));
      }
    }
    setBusy(null);
    await onChanged();
  };

  const readAgain = async (fileId: string, name: string, confirm?: boolean) => {
    setError(null);
    setBusy(name);
    try {
      const { results: got } = await modulesApi.readFile(id, fileId, confirm);
      setResults((r) => [...r.filter((x) => x.intake.name !== name), ...got.map((g) => ({ intake: g, file: null }))]);
    } catch (e) { setError(errorText(e)); }
    setBusy(null);
    await onChanged();
  };

  const readLink = async (url: string) => {
    setError(null);
    setBusy("the link");
    try {
      const { results: got } = await modulesApi.link(id, url);
      setResults((r) => [...r.filter((x) => !got.some((g) => g.name === x.intake.name)), ...got.map((g) => ({ intake: g, file: null }))]);
    } catch (e) {
      if (needsUpdate(e)) onUpdate();
      else setError(errorText(e));
    }
    setBusy(null);
    await onChanged();
  };

  const rows = fileRows(data, results);
  const shown = all ? rows : rows.slice(0, FEW);
  return (
    <section className={bare ? undefined : s.card} aria-label="Files">
      {bare ? null : <div className={s.cardHead}><h2>Requirements and data</h2><InfoTip label="Requirements and data">{TIPS.modulesDrop}</InfoTip></div>}
      {error ? <div className={`${s.note} ${s.note_bad}`} role="alert"><span>{error}</span><div className={s.r}><Button size="sm" onClick={() => setError(null)}>Close</Button></div></div> : null}
      <div
        className={m.drop} data-over={over} data-compact={bare && rows.length > 0}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); void send([...e.dataTransfer.files]); }}
      >
        <div className={m.glyph} aria-hidden="true">PDF</div>
        <div>
          <b>{busy ? `Reading ${busy}…` : bare && rows.length ? "Drop more files" : "Drop files here"}</b>
          {bare && rows.length ? null : <span className={s.muted}>The client's document, exports, or a zip of them</span>}
        </div>
        <Button variant={bare && rows.length ? "secondary" : "primary"} loading={!!busy} disabled={!!busy} onClick={() => input.current?.click()}>{bare && rows.length ? "Add files" : "Choose files"}</Button>
        <input ref={input} type="file" multiple hidden accept=".pdf,.docx,.xlsx,.xlsm,.csv,.tsv,.txt,.zip" aria-label="Choose files" onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ""; void send(f); }} />
      </div>
      <div className={m.inline}>
        <LinkField busy={!!busy} onRead={(url) => void readLink(url)} />
        <InfoTip label="Read link">{TIPS.link}</InfoTip>
      </div>
      {shown.map((r) => (
        <div key={r.key} className={m.fileRow}>
          <div><b>{r.name}</b><small>{r.text}</small></div>
          {r.choices.length && r.file ? (
            <div className={m.inline}>
              <Select aria-label={`Step for ${r.name}`} value={pick[r.name] ?? ""} onChange={(e) => setPick((x) => ({ ...x, [r.name]: e.target.value }))}>
                <option value="">Choose the step</option>
                {r.choices.map((c) => <option key={`${c.module}:${c.step}`} value={`${c.module}:${c.step}`}>{c.label}</option>)}
              </Select>
              <Button size="sm" disabled={!pick[r.name] || !!busy} onClick={() => void send([r.file as File], pick[r.name])}>Place</Button>
            </div>
          ) : r.fileId ? (
            <div className={m.inline}>
              {r.again ? <Button size="sm" disabled={!!busy} onClick={() => void readAgain(r.fileId as string, r.name, r.changed)}>{r.changed ? "Replace" : "Read again"}</Button> : null}
              <Button size="sm" disabled={!!busy} onClick={() => void modulesApi.removeFile(id, r.fileId as string).then(onChanged).catch((e) => setError(errorText(e)))}>Remove</Button>
            </div>
          ) : <span />}
        </div>
      ))}
      {rows.length > FEW ? <div className={m.fileRow}><button type="button" className={s.link} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${rows.length} files`}</button><span /></div> : null}
    </section>
  );
}
