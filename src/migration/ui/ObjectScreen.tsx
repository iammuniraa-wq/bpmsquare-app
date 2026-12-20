"use client";
// The page /migration/<project>/<object>: its own header with a back arrow, and the tabs Fields, Values and Records.
import { useEffect } from "react";
import type { ObjectDetail, ObjectId, ProjectView } from "../contract";
import { Button, Tabs, useUrlTab, type TabDef } from "../host/ui";
import { api, paths, startTicker } from "./api";
import { ErrorBox, Skeleton, undecidedCount, useLoad } from "./dataKit";
import FieldsTab from "./FieldsTab";
import MappingTab from "./MappingTab";
import RecordsTab from "./RecordsTab";
import ValuesTab from "./ValuesTab";
import { num, pill } from "./words";
import s from "./data.module.css";

export const OBJECT_TABS = ["fields", "mapping", "values", "records"] as const;
export type ObjectTab = (typeof OBJECT_TABS)[number];

export type ObjectScreenViewProps = {
  id: string; object: ObjectId; view: ProjectView; detail: ObjectDetail; tab: string; setTab: (t: string) => void;
  act: (a: string) => void; reload: () => Promise<void>; setView: (v: ProjectView) => void;
  /** A tab that answers with the object as it is afterwards hands it back here. */
  setDetail?: (d: ObjectDetail) => void;
};

export function ObjectScreenView({ id, object, view, detail, tab, setTab, act, reload, setView, setDetail }: ObjectScreenViewProps) {
  const o = view.objects.find((x) => x.id === object) ?? detail.object;
  const todo = undecidedCount(detail.values);
  const tabs: TabDef[] = [
    { id: "fields", label: "Fields" },
    { id: "mapping", label: "AI mapping", count: (detail.proposal?.items ?? []).filter((i) => i.status === "open" && i.confidence === "check").length || undefined },
    { id: "values", label: "Values", count: todo },
    { id: "records", label: "Records" },
  ];
  const props = { id, view, act, reload, setView, object };
  return (
    <div className={s.page}>
      <div className={s.pageHead}>
        <Button iconOnly variant="quiet" href={paths.project(id, "data")} aria-label="Back to the data" className={s.back}>←</Button>
        <h1>{o.label}</h1>
        <span className={s.ref}>{num(o.total)} records</span>
        {o.failed > 0 ? pill(`${num(o.failed)} not loaded`, "bad") : o.waiting > 0 ? pill(`${num(o.waiting)} waiting`, "warn") : o.total > 0 ? pill("Ready", "ok") : pill("Not read", "info")}
      </div>
      <Tabs tabs={tabs} value={tab} onChange={setTab} label={`${o.label} sections`} />
      {tab === "mapping" ? <MappingTab {...props} detail={detail} onDetail={(d) => { setDetail?.(d); void reload(); }} /> : tab === "values" ? <ValuesTab {...props} detail={detail} /> : tab === "records" ? <RecordsTab {...props} /> : <FieldsTab {...props} detail={detail} />}
    </div>
  );
}

/** Loads the project and the object, keeps them fresh while work is running, and chooses the tab from the address. */
export default function ObjectScreen({ id, object }: { id: string; object: ObjectId }) {
  const [tab, setTab] = useUrlTab(OBJECT_TABS);
  const project = useLoad(() => api.project(id), id);
  const detail = useLoad(() => api.object(id, object), `${id}|${object}`);
  const active = !!project.data?.activity;

  // The page is its own screen, so it keeps the work going as the project frame does: a slice every few seconds while something runs.
  useEffect(() => {
    if (!active) return;
    const t = startTicker({
      tick: () => api.tick(id),
      onView: (v) => { project.set(v); if (!v.activity) detail.retry(); },
      onError: () => undefined,
      visible: () => document.visibilityState !== "hidden",
      setTimer: (fn, ms) => window.setTimeout(fn, ms),
      clearTimer: (h) => window.clearTimeout(h as number),
    });
    return () => t.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, id]);

  const reload = async () => { project.set(await api.project(id)); };
  const act = (a: string) => {
    const [kind, obj, t] = a.split(":");
    if (kind === "object" && obj && obj !== object) { window.location.assign(paths.object(id, obj as ObjectId, t)); return; }
    if (kind === "object" && t) setTab(t);
    else if (kind === "tab") window.location.assign(paths.project(id, obj));
  };

  if (project.error || detail.error) return <div className={s.page}><ErrorBox message={project.error ?? detail.error ?? ""} onRetry={() => { project.retry(); detail.retry(); }} /></div>;
  if (!project.data || !detail.data) return <div className={s.page}><Skeleton rows={6} /></div>;
  return (
    <ObjectScreenView
      key={`${id}|${object}`} id={id} object={object} view={project.data} detail={detail.data} tab={tab} setTab={setTab}
      act={act} reload={reload} setView={project.set} setDetail={detail.set}
    />
  );
}
