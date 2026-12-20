"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, InfoTip } from "../host/ui";
import type { ModuleCard, ModulesView } from "../modules/views";
import { errorText, modulesApi, needsUpdate, type TabProps } from "./api";
import DropZone from "./DropZone";
import ModuleScreen from "./ModuleScreen";
import { TIPS } from "./tips";
import { num, pill, plural, type Tone } from "./words";
import s from "./migration.module.css";
import m from "./modules.module.css";


export const CARD_STATE: Record<ModuleCard["state"], { label: string; tone: Tone }> = {
  planned: { label: "Not built yet", tone: "neutral" },
  not_started: { label: "Not started", tone: "neutral" },
  in_progress: { label: "In progress", tone: "info" },
  ready: { label: "Ready to load", tone: "ok" },
  done: { label: "Done", tone: "ok" },
};

export { kindLabel, tooBig, MAX_SEND } from "./DropZone";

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
  const [open, setOpen] = useState<string | null>(null);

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

  if (update) {
    return <div className={s.card}><div className={s.empty} role="status"><b>An update is needed</b>Modules open here as soon as your administrator has finished the update.<span className={s.emptyAct}><Button onClick={() => { setUpdate(false); void reload(); }}>Check again</Button></span></div></div>;
  }
  if (open) return <ModuleScreen id={id} module={open} onBack={() => { setOpen(null); void reload(); }} />;
  if (!data) {
    return error
      ? <div className={`${s.note} ${s.note_bad}`} role="alert"><span>{error}</span><div className={s.r}><Button size="sm" onClick={() => void reload()}>Try again</Button></div></div>
      : <div className={s.card} aria-busy="true"><div className={s.skeleton} role="status" aria-label="Loading"><i /><i /><i /></div></div>;
  }
  const built = data.modules.filter((c) => c.available).length;
  return (
    <div>
      <DropZone id={id} data={data} onChanged={reload} onUpdate={() => setUpdate(true)} />
      <section className={s.card} aria-label="Modules">
        <div className={s.cardHead}><h2>Modules</h2><InfoTip label="Modules">{TIPS.modulesOrder}</InfoTip><span className={`${s.muted} ${s.r}`} style={{ marginLeft: "auto" }}>{num(built)} of {num(data.modules.length)} built</span></div>
        <ModuleGrid cards={data.modules} onOpen={setOpen} />
      </section>
    </div>
  );
}
