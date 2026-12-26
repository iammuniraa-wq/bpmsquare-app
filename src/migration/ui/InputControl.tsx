"use client";

import { useRef, useState } from "react";
import { InfoTip } from "../host/ui";
import { errorText, modulesApi } from "./api";
import { needsStorage, tooBig } from "./DropZone";
import { TIPS } from "./tips";
import s from "./building.module.css";

export type InputKind = "system" | "file" | "link";

/** One field and one button: the address of a file the server collects. */
export function LinkField({ busy, onRead }: { busy: boolean; onRead: (url: string) => void }) {
  const [url, setUrl] = useState("");
  return (
    <span className={s.reasonRow}>
      <input className={s.reason} type="url" inputMode="url" value={url} maxLength={2000} onChange={(e) => setUrl(e.target.value)} aria-label="Link to the file" placeholder="https://…" />
      <button type="button" className={s.tick} disabled={busy || !url.trim()} onClick={() => onRead(url.trim())}>Read link</button>
    </span>
  );
}

/** System | File | Link, the same for every item. `place` is "module:step" or "module:step:item". */
export default function InputControl({ projectId, place, use, system, hasFile, onSystem, onUse, onDone }: {
  projectId: string; place: string; use: InputKind | null; system: boolean; hasFile: boolean;
  onSystem?: () => Promise<unknown>; onUse?: (input: "file" | "link") => Promise<unknown>; onDone: () => Promise<unknown> | void;
}) {
  const [busy, setBusy] = useState(false);
  const [linking, setLinking] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);

  const run = async (act: () => Promise<{ results?: { note: string | null; placed: unknown }[] } | unknown>) => {
    setBusy(true);
    setNote(null);
    try {
      const got = await act();
      const refused = (got as { results?: { note: string | null; placed: unknown }[] } | undefined)?.results?.find((r) => !r.placed && r.note);
      if (refused) setNote(refused.note);
      else setLinking(false);
    } catch (e) {
      setNote(errorText(e));
    }
    setBusy(false);
    await onDone();
  };

  const give = (file: File | undefined) => {
    if (!file) return;
    const big = tooBig(file);
    if (big) { setNote(big); return; }
    void run(() => (needsStorage(file) ? modulesApi.dropLarge(projectId, file, place) : modulesApi.drop(projectId, file, place)));
  };

  const button = (kind: InputKind, label: string, press: () => void) => (
    <button key={kind} type="button" className={s.filter} aria-pressed={use === kind} disabled={busy} onClick={press}>{label}</button>
  );

  return (
    <div className={s.inputs}>
      <div className={s.filters} role="group" aria-label="Input">
        {system && onSystem ? button("system", "System", () => void run(onSystem)) : null}
        {button("file", "File", () => (hasFile && use !== "file" && onUse ? void run(() => onUse("file")) : picker.current?.click()))}
        {button("link", "Link", () => setLinking(!linking))}
        <InfoTip label="Input">{TIPS.inputs}</InfoTip>
      </div>
      <input ref={picker} type="file" hidden accept=".pdf,.docx,.xlsx,.xlsm,.csv,.tsv,.txt,.zip" aria-label="Choose a file" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; give(f); }} />
      {linking ? <LinkField busy={busy} onRead={(url) => void run(() => modulesApi.link(projectId, url, place))} /> : null}
      {note ? <small className={s.refusal} role="alert">{note}</small> : null}
    </div>
  );
}
