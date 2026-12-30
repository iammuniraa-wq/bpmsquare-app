"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { Option } from "../modules/cardTypes";
import type { BuildingView, FloorView } from "../modules/buildingView";
import type { FloorId } from "../modules/floors";
import { InfoTip, MoreMenu } from "../host/ui";
import { useProject } from "./api";
import Building from "./Building";
import { FailedCard, FloorLoading, HoldCard, LoadingCard, ReadingCard, SkeletonCard, UpdateCard } from "./BuildingFaces";
import { connectionRole, useBuildingPanels } from "./BuildingPanels";
import FilesCard from "./BuildingFiles";
import FloorCardView from "./FloorCardView";
import ItemPanel from "./ItemPanel";
import QuestionCard from "./QuestionCard";
import SayBar from "./SayBar";
import { ProjectFrame, ProjectGate } from "./ProjectScreen";
import { countOf, faceOf, floorWithHand, hasEffect, isLocalOption, needsFiles, notGivenLine, pinsOf, placeholderFor, skeletonFloors } from "./buildingLogic";
import { useBuilding } from "./useBuilding";
import { TIPS } from "./tips";
import s from "./building.module.css";

/** The project's screen: the company as a building, one question at a time, one button held to build. */
export default function BuildingScreen({ id, onNeedsUpdate }: { id: string; /** Called with the migration number while the database update is pending, so the caller can open the old view. */ onNeedsUpdate?: (code: string) => void }) {
  const router = useRouter();
  const project = useProject(id);
  const b = useBuilding(id);
  const panels = useBuildingPanels(id, project, () => { void b.refresh(); });
  const [item, setItem] = useState<{ module: FloorView["items"][number]["module"]; step: string; title?: string } | null>(null);
  const [acted, setActed] = useState(false);
  const [skipFiles, setSkipFiles] = useState(false);
  const [handFloor, setHandFloor] = useState<FloorId | null>(null);
  const rightRef = useRef<HTMLDivElement>(null);
  const view = b.view;

  useEffect(() => { try { if (window.sessionStorage.getItem(`mig:files:${id}`) === "1") setSkipFiles(true); } catch { /* storage is off */ } }, [id]);
  const continueFiles = () => { setSkipFiles(true); try { window.sessionStorage.setItem(`mig:files:${id}`, "1"); } catch { /* storage is off */ } };

  // On a phone the card sits below the building: a floor that was just opened brings its card into view.
  const floorId = b.floor?.data ? b.floor.id : null;
  useEffect(() => {
    if (!floorId || typeof window === "undefined" || !window.matchMedia("(max-width: 900px)").matches) return;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    rightRef.current?.scrollIntoView({ block: "start", behavior: calm ? "auto" : "smooth" });
  }, [floorId]);

  useEffect(() => { if (b.update && onNeedsUpdate) onNeedsUpdate(b.update); }, [b.update, onNeedsUpdate]);

  // A load and a reading are driven by the project's own tick; the building follows each answer. When the project does not show work yet, look again now and then.
  const working = !!view && ((!!view.run && view.run.state !== "stopped") || view.reading.state === "reading" || view.reading.state === "waiting");
  const lastProject = useRef(project.view);
  useEffect(() => {
    if (project.view === lastProject.current) return;
    lastProject.current = project.view;
    if (working) void b.refresh();
  }, [project.view, working, b]);
  const projectBusy = !!project.view?.activity;
  useEffect(() => {
    if (!working || projectBusy) return;
    const t = window.setInterval(() => { void project.reload(); void b.refresh(); }, 4000);
    return () => window.clearInterval(t);
  }, [working, projectBusy, project, b]);

  if (!project.view) {
    return <ProjectGate state={project.loading ? "loading" : project.needsUpdate ? "update" : "error"} message={project.error} onRetry={() => void project.reload()} />;
  }
  const pv = project.view;
  const stage = pv.project.stage;
  const idle = !pv.activity;
  const open = stage !== "live" && stage !== "cleared";

  const face = view ? faceOf(view, !!b.floor) : null;
  const refusal = view?.card?.rule === "refusal";
  const busy = b.doing !== null;
  const skeleton = !view || (view.card?.rule === "setup" && view.reading.state === "none" && view.total === 0);
  const floors = view ? view.floors : skeletonFloors();
  const count = view && !skeleton ? countOf(view) : null;

  const openItem = (itemId: string) => { const [module, step] = itemId.split(":"); if (module && step) setItem({ module: module as FloorView["items"][number]["module"], step }); };
  const openFloor = (fid: FloorId) => { setActed(true); setHandFloor(null); void b.openFloor(fid); };
  const afterRun = () => { void project.reload(); };

  const choose = async (shown: string, opt: Option, value?: string, detail?: { except?: string[]; notThese?: string[]; map?: Record<string, string[]> }) => {
    const card = view?.card;
    if (!card || card.id !== shown) return;
    setActed(true);
    if (isLocalOption(opt)) {
      for (const e of opt.effects) {
        if (e.do === "open") {
          if (e.panel === "connection") panels.open({ kind: "connect", role: connectionRole(pv) });
          else if (e.panel === "companies") panels.open({ kind: "companies" });
          else if (e.panel === "files") panels.open({ kind: "data" });
          else if (e.panel === "day") panels.open({ kind: "details" });
          else if (e.panel === "item") openItem(e.item);
          else if (view) { const f = floorWithHand(view); if (f) { setHandFloor(f); void b.openFloor(f); } }
        } else if (e.do === "read") { await b.read(false); afterRun(); }
        else if (e.do === "sign") { if (await project.act("sign")) void b.refresh(); }
        else if (e.do === "company") b.pickCompany(e.code);
      }
      return;
    }
    const ok = await b.choose(card.id, opt.id, value, detail);
    if (ok) {
      if (hasEffect(opt, "retry") || hasEffect(opt, "recheck")) afterRun();
      const panel = hasEffect(opt, "open")?.panel;
      if (panel === "connection") panels.open({ kind: "connect", role: connectionRole(pv) });
    }
  };

  const stop = () => { void project.act("stop").then(() => b.refresh()); };
  const hold = async () => { setActed(true); if (await b.load(view?.system ?? "test")) afterRun(); };
  const holdFloor = async (fid: FloorId) => { setActed(true); if (await b.load(view?.system ?? "test", [fid])) afterRun(); };

  const menu = (
    <MoreMenu label="More" items={[
      { label: "Connection", onSelect: () => panels.open({ kind: "connect", role: connectionRole(pv) }) },
      { label: "Production connection (live load only)", onSelect: () => panels.open({ kind: "connect", role: "target_live" }), hidden: stage !== "signed_off" },
      { label: "Bridge to the old database", onSelect: () => panels.open({ kind: "bridge" }), hidden: pv.project.access !== "bridge" },
      { label: "Companies", onSelect: () => panels.open({ kind: "companies" }) },
      { label: "Name and day", onSelect: () => panels.open({ kind: "details" }), hidden: stage === "cleared" },
      { label: "Files", onSelect: () => panels.open({ kind: "data" }) },
      { label: "History", onSelect: () => panels.open({ kind: "history" }) },
      { label: "", divider: true },
      { label: "Read D365 again", onSelect: () => { void b.read(true).then(afterRun); }, hidden: !open || !idle || busy },
      { label: "Stop the work", onSelect: stop, hidden: idle },
      { label: "Old view", onSelect: () => router.push(`/migration/${id}?view=old`) },
      { label: "", divider: true },
      { label: "Clear data", danger: true, onSelect: () => panels.open({ kind: "clear" }), hidden: stage === "cleared" || !idle },
      { label: "Delete", danger: true, onSelect: () => panels.open({ kind: "delete" }), hidden: !idle },
    ]} />
  );

  const frameView = { ...pv, activity: null };
  const address = (() => {
    const url = pv.systems.find((x) => x.role === (view?.system === "live" ? "target_live" : "target_test"))?.config.url;
    try { return url ? new URL(url).host : null; } catch { return null; }
  })();
  const askFiles = !!view && face === "card" && needsFiles(view, skipFiles);
  const problem = project.problem ?? b.problem ?? (b.error && !view ? b.error : null);
  const sayOff = !view || face === "update" || (face === "loading" && !refusal) || (face === "reading");

  let right: React.ReactNode;
  if (!view || face === null) right = b.error ? <FloorLoading error={b.error} onBack={() => undefined} onRetry={() => void b.refresh()} /> : <SkeletonCard />;
  else if (face === "update") right = <UpdateCard code={view.needs_update ?? "0287"} />;
  else if (face === "floor" && b.floor) {
    right = b.floor.data ? (
      <FloorCardView
        projectId={id} view={b.floor.data} sourceCode={view.source?.code ?? null} busy={busy}
        onBack={b.closeFloor} openHand={handFloor === b.floor.id} onCard={(cid) => void b.showCard(cid)}
        load={{ system: view.system, may: !!view.floors.find((f) => f.id === b.floor?.id)?.may_load, onHold: () => void holdFloor(b.floor?.id as FloorId) }}
        onItem={(module, step) => setItem({ module, step, title: b.floor?.data?.items.find((i) => i.module === module && i.step === step)?.label ?? "Item" })}
        onTick={(line, done, reason) => void b.tick(line.module, line.step, line.item, done, reason)}
        onChanged={() => void b.openFloor(b.floor?.id as FloorId)}
      />
    ) : <FloorLoading error={b.floor.error} onBack={b.closeFloor} onRetry={() => void b.openFloor(b.floor?.id as FloorId)} />;
  } else if (face === "loading" && view.run) right = <LoadingCard run={view.run} onStop={stop} busy={busy} />;
  else if (face === "reading") right = <ReadingCard reading={view.reading} source={view.source} onStop={stop} busy={busy} />;
  else if (face === "failed") right = <FailedCard reading={view.reading} busy={busy} onConnection={() => panels.open({ kind: "connect", role: connectionRole(pv) })} onRetry={() => void b.read(true).then(afterRun)} />;
  else if (askFiles) right = <FilesCard id={id} busy={busy} onContinue={continueFiles} onUpdate={() => { void project.reload(); }} />;
  else if (face === "card" && view.card) {
    right = (
      <QuestionCard
        key={view.card.id} card={view.card} recommended={view.card.recommended} dots={view.dots} undo={view.undo}
        sourceCode={view.source?.code ?? null} companies={view.companies.map((c) => c.code)} confirm={b.confirm && b.confirm.card === view.card.id ? b.confirm : null} busy={busy} focus={acted}
        onChoose={(cid, oid, value, detail) => { const o = view.card?.id === cid ? view.card.options.find((x) => x.id === oid) : undefined; if (o) void choose(cid, o, value, detail); }}
        onLater={() => view.card && void b.later(view.card.id)}
        onUndo={() => void b.undo()}
        onOpenItem={openItem}
      />
    );
  } else right = <HoldCard view={view} address={address} busy={busy} onHold={() => void hold()} onUndo={() => void b.undo()} />;

  return (
    <>
      <ProjectFrame compact view={frameView} primary={null} busy={project.busy} menu={menu} problem={problem} onDismiss={() => { project.clearProblem(); b.clearProblem(); }} onAct={(a) => { if (a === "details") panels.open({ kind: "details" }); }}>
        <div className={s.bar}>
          {view && view.companies.length > 1 ? (
            <div className={s.seg} role="group" aria-label="Company">
              {view.companies.map((c) => (
                <button key={c.code} type="button" aria-pressed={c.code === b.company} disabled={working || busy} onClick={() => b.pickCompany(c.code)} title={c.name}>{c.code}</button>
              ))}
            </div>
          ) : null}
          {view ? <span className={s.system}>{view.system === "live" ? "Live system" : "Test system"}<InfoTip label="the system">{TIPS.buildSystem}</InfoTip></span> : null}
        </div>
        <div className={s.stage}>
          <div className={s.left}>
            <Building
              floors={floors} pins={view ? pinsOf(view) : {}} active={view?.run?.floor ?? null} selected={b.floor?.id ?? null} skeleton={skeleton}
              onOpen={openFloor}
            />
            <div className={s.count} aria-live="off">
              {count ? <><span className={s.big}>{count.big}</span><span className={s.muted}>{count.caption}</span></> : <span className={s.muted}>{view ? "Nothing is read yet." : "\u00a0"}<InfoTip label="the building">{TIPS.building}</InfoTip></span>}
            </div>
          </div>
          <div className={s.right} ref={rightRef}>
            {view && view.reading.state === "failed" && face !== "failed" && view.reading.message ? <p className={s.warnLine} role="status">D365 said: {view.reading.message}</p> : null}
            {view && view.reading.state !== "failed" && face !== "update" && notGivenLine(view.reading) ? <p className={s.warnLine} role="status">{notGivenLine(view.reading)}</p> : null}
            {right}
          </div>
        </div>
        {face !== "update" && view ? (
          <div className={s.sayDock}>
            <SayBar placeholder={placeholderFor(view.card)} disabled={sayOff} busy={busy} onSay={(t) => b.say(t, view.card?.id ?? null)} />
            <p className={s.status} role="status">{b.line}</p>
          </div>
        ) : <p className={s.status} role="status">{b.line}</p>}
      </ProjectFrame>
      {panels.node}
      {item ? <ItemPanel projectId={id} module={item.module} step={item.step} company={b.company} sourceCode={view?.source?.code ?? null} title={item.title} onClose={() => setItem(null)} /> : null}
    </>
  );
}
