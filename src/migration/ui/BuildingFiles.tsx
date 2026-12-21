"use client";

// A fresh set-up or a move has nothing to read yet: this is its first card. The files go in here; the questions come after they are read.
import { useCallback, useEffect, useState } from "react";
import type { ModulesView } from "../modules/views";
import { modulesApi } from "./api";
import DropZone from "./DropZone";
import { Title } from "./QuestionCard";
import s from "./building.module.css";

export default function FilesCard({ id, onContinue, onUpdate, busy }: { id: string; onContinue: () => void; onUpdate: () => void; busy: boolean }) {
  const [data, setData] = useState<ModulesView | null>(null);
  const load = useCallback(async () => {
    try { setData(await modulesApi.list(id)); } catch { /* the drop zone says what went wrong when a file is sent */ }
  }, [id]);
  useEffect(() => { void load(); }, [load]);
  const has = (data?.files.length ?? 0) > 0;
  return (
    <section className={`${s.card} ${s.in}`} aria-live="polite" data-face="files">
      <Title tip="filesDrop">Drop the requirements document and the data files.</Title>
      <div className={s.dropCard}><DropZone id={id} data={data} onChanged={load} onUpdate={onUpdate} bare /></div>
      <div className={`${s.opts} ${s.dropAct}`}>
        <button type="button" className={`${s.opt} ${has ? s.rec : ""}`} disabled={busy} onClick={onContinue}><span className={s.optMain}><b>{has ? "Continue" : "I have no files yet"}</b></span></button>
      </div>
    </section>
  );
}
