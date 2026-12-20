"use client";

import { useCallback, useEffect, useState } from "react";
import type { BuildView } from "../api/build";
import { Button, useUrlTab } from "../host/ui";
import { MODULE_IDS } from "../modules/types";
import type { ModulesView } from "../modules/views";
import { buildApi, errorText, modulesApi, needsUpdate } from "./api";
import { LevelStack, PrereqCard } from "./BuildOrder";

import DropZone from "./DropZone";
import ModuleScreen from "./ModuleScreen";
import s from "./migration.module.css";

export { CARD_STATE } from "./BuildOrder";
export { kindLabel, tooBig, MAX_SEND } from "./DropZone";

const MODULE_URL = ["", ...MODULE_IDS] as const;

/** The body of the project screen: the prerequisites, one drop zone, and the build order with its modules. A module opens in place of it. */
export default function ModulesTab({ id, onOpenConnection }: { id: string; onOpenConnection: () => void }) {
  const [data, setData] = useState<ModulesView | null>(null);
  const [build, setBuild] = useState<BuildView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [update, setUpdate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useUrlTab(MODULE_URL, "module", "");

  const reload = useCallback(async () => {
    try {
      const [d, b] = await Promise.all([modulesApi.list(id), buildApi.get(id)]);
      setData(d);
      setBuild(b);
      setError(null);
    } catch (e) {
      if (needsUpdate(e)) setUpdate(true);
      else setError(errorText(e));
    }
  }, [id]);
  useEffect(() => { void reload(); }, [reload]);

  const run = async (job: () => Promise<BuildView>) => {
    setBusy(true);
    try { setBuild(await job()); setError(null); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };

  if (update) {
    return <div className={s.card}><div className={s.empty} role="status"><b>An update is needed</b>Modules open here as soon as your administrator has finished the update.<span className={s.emptyAct}><Button onClick={() => { setUpdate(false); void reload(); }}>Check again</Button></span></div></div>;
  }
  if (open) return <ModuleScreen id={id} module={open} onBack={() => { setOpen(""); void reload(); }} />;
  if (!data || !build) {
    return error
      ? <div className={`${s.note} ${s.note_bad}`} role="alert"><span>{error}</span><div className={s.r}><Button size="sm" onClick={() => void reload()}>Try again</Button></div></div>
      : <div className={s.card} aria-busy="true"><div className={s.skeleton} role="status" aria-label="Loading"><i /><i /><i /></div></div>;
  }
  return (
    <div>
      {error ? <div className={`${s.note} ${s.note_bad}`} role="alert"><span>{error}</span><div className={s.r}><Button size="sm" onClick={() => setError(null)}>Close</Button></div></div> : null}
      <PrereqCard view={build} busy={busy} onCheck={() => void run(() => buildApi.check(id))} onOpenConnection={onOpenConnection} />
      <DropZone id={id} data={data} onChanged={reload} onUpdate={() => setUpdate(true)} />
      <LevelStack id={id} view={build} busy={busy} onOpen={setOpen} onMark={(level, done) => void run(() => buildApi.mark(id, level, done))} />
    </div>
  );
}
