"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ObjectId, ProjectView, SystemRole } from "../contract";
import { OBJECT_IDS } from "../contract";
import { Button, Field, Input, MoreMenu, SidePanel } from "../host/ui";
import { api, errorText, isServerAction, paths, useProject, type TabProps } from "./api";
import { STAGE, num, pill } from "./words";
import { TIPS } from "./tips";
import Overview from "./Overview";
import Companies from "./Companies";
import DataTab from "./DataTab";
import ModulesTab from "./ModulesTab";
import RunsTab from "./RunsTab";
import TotalsTab from "./TotalsTab";
import ConnectPanel from "./ConnectPanel";
import BridgePanel from "./BridgePanel";
import FinalPanel from "./FinalPanel";
import s from "./migration.module.css";

// Where an action that used to open a tab opens now: the project screen is the modules and nothing else, the rest sits in panels.
const PANEL_OF: Record<string, PanelKind> = { over: "status", overview: "status", companies: "companies", cos: "companies", data: "data", runs: "history", totals: "history", match: "history" };
const ROLES: SystemRole[] = ["source", "target_test", "target_live"];

export type PanelKind = "status" | "companies" | "data" | "history";
export type Panel = { kind: "connect"; role: SystemRole } | { kind: "bridge" } | { kind: "final" } | { kind: "details" } | { kind: "clear" } | { kind: "delete" } | { kind: PanelKind };
export type Primary = { label: string; action: string; disabled?: boolean };

/** The one primary button of the header: the next step. Finished, cleared or at work, there is none. */
export function primaryFor(view: ProjectView): Primary | null {
  const stage = view.project.stage;
  if (stage === "live" || stage === "cleared" || view.activity) return null;
  const next = view.next;
  if (!next.button || next.action === "none") return null;
  return { label: next.button, action: next.action };
}

/** The line that says what runs now. Without a count it shows that work goes on, not how far it is. */
export function ProgressLine({ activity }: { activity: NonNullable<ProjectView["activity"]> }) {
  const known = activity.total > 0;
  const pct = known ? Math.min(100, Math.round((activity.done / activity.total) * 100)) : 0;
  return (
    <div className={s.progress} role="status" aria-live="polite">
      <b>{activity.label}</b>
      <div className={s.grow}>
        <div className={`${s.meter} ${known ? "" : s.wait}`} role="progressbar" aria-label={activity.label} aria-valuemin={0} aria-valuemax={known ? activity.total : undefined} aria-valuenow={known ? activity.done : undefined}>
          <i style={known ? { width: `${pct}%` } : undefined} />
        </div>
      </div>
      {known ? <span>{num(activity.done)} of {num(activity.total)}</span> : null}
    </div>
  );
}

/** Everything of the project screen that is not its body: one header, one primary button, the More menu and the progress line. */
export function ProjectFrame({ view, primary, busy, menu, problem, onDismiss, onAct, compact, children }: {
  view: ProjectView; primary: Primary | null; busy: string | null; /** A slimmer header on phones, for the building screen. */ compact?: boolean;
  menu: React.ReactNode; problem: string | null; onDismiss: () => void; onAct: (action: string) => void; children: React.ReactNode;
}) {
  const stage = STAGE[view.project.stage];
  return (
    <div className={`${s.page} ${compact ? s.compact : ""}`}>
      <div className={`bpm-page-header ${s.head}`}>
        <div className={s.headMain}>
          <Link className={s.back} href={paths.list} aria-label="Back to the list">←</Link>
          <h1 className="bpm-page-header-title" tabIndex={-1} data-mig-title="">{view.project.name}</h1>
          <span className={s.ref}>{view.project.ref}</span>
          {pill(stage.label, stage.tone)}
        </div>
        <div className={s.acts}>
          {primary ? <Button variant="primary" loading={busy === primary.action} disabled={primary.disabled || !!busy} onClick={() => onAct(primary.action)}>{primary.label}</Button> : null}
          {menu}
        </div>
      </div>
      {view.activity ? <ProgressLine activity={view.activity} /> : null}
      {problem ? (
        <div className={`${s.note} ${s.note_bad}`} role="alert" style={{ marginTop: 8, marginBottom: 0 }}><span>{problem}</span>
          <div className={s.r}><Button size="sm" onClick={onDismiss}>Close</Button></div>
        </div>
      ) : null}
      {(view.warnings ?? []).map((w) => (
        <div key={w} className={`${s.note} ${s.note_warn}`} role="status" style={{ marginTop: 8, marginBottom: 0 }}><span>{w}</span>
          <div className={s.r}><Button size="sm" onClick={() => onAct("details")}>Name them</Button></div>
        </div>
      ))}
      <div className={s.spacer} />
      {children}
    </div>
  );
}

/** The screen before there is a project to show: loading, the update that is still needed, or an error with a retry. */
export function ProjectGate({ state, message, onRetry }: { state: "loading" | "update" | "error"; message?: string | null; onRetry: () => void }) {
  return (
    <div className={s.page}>
      <div className={`bpm-page-header ${s.head}`}>
        <div className={s.headMain}>
          <Link className={s.back} href={paths.list} aria-label="Back to the list">←</Link>
          <h1 className="bpm-page-header-title">Migration</h1>
        </div>
      </div>
      <div className={s.spacer} />
      {state === "loading" ? <div className={s.card} aria-busy="true"><div className={s.skeleton} role="status" aria-label="Loading"><i /><i /><i /><i /><i /></div></div> : null}
      {state === "update" ? (
        <div className={s.card}>
          <div className={s.empty} role="status"><b>An update is needed</b>Migration opens here as soon as your administrator has finished the update.
            <span className={s.emptyAct}><Button onClick={onRetry}>Check again</Button></span>
          </div>
        </div>
      ) : null}
      {state === "error" ? (
        <div className={`${s.note} ${s.note_bad}`} role="alert"><span><b>The migration could not be loaded.</b> {message}</span>
          <div className={s.r}><Button size="sm" onClick={onRetry}>Try again</Button></div>
        </div>
      ) : null}
    </div>
  );
}

export function DetailsPanel({ id, view, onClose, onSaved }: { id: string; view: ProjectView; onClose: () => void; onSaved: () => Promise<void> }) {
  const [name, setName] = useState(view.project.name);
  const [cutover, setCutover] = useState(view.project.cutover ?? "");
  const [control, setControl] = useState((view.project.options.control_accounts ?? []).join(", "));
  const [order, setOrder] = useState(view.project.options.dimension_order ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    if (!name.trim()) { setError("Give the migration a name."); return; }
    setBusy(true);
    setError(null);
    try {
      await api.patchProject(id, { name: name.trim(), cutover: cutover || null, control_accounts: control.split(/[,;]/).map((x) => x.trim()).filter(Boolean), dimension_order: order.trim() || null });
      await onSaved();
      onClose();
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };
  return (
    <SidePanel title="Name, day and accounts" onClose={onClose} footer={<Button variant="primary" loading={busy} onClick={() => void save()}>Done</Button>}>
      <div className={s.panel}>
        <Field label="Name" info={TIPS.name}><Input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Balances as of" info={TIPS.cutover}><Input type="date" value={cutover} onChange={(e) => setCutover(e.target.value)} /></Field>
        <Field label="Control accounts" info={TIPS.control}><Input value={control} placeholder="1200, 2100" spellCheck={false} autoComplete="off" onChange={(e) => setControl(e.target.value)} /></Field>
        <Field label="Dimension order" info={TIPS.dimOrder}><Input value={order} placeholder="Department-CostCenter" spellCheck={false} autoComplete="off" onChange={(e) => setOrder(e.target.value)} /></Field>
        {error ? <div className={`${s.note} ${s.note_bad}`} role="alert"><span>{error}</span></div> : null}
      </div>
    </SidePanel>
  );
}

/** Clear data and Delete ask first, and say what goes and what stays. */
export function ConfirmPanel({ kind, name, busy, error, onClose, onConfirm }: {
  kind: "clear" | "delete"; name: string; busy: boolean; error: string | null; onClose: () => void; onConfirm: () => void;
}) {
  const clear = kind === "clear";
  return (
    <SidePanel
      title={clear ? "Clear data" : "Delete the migration"}
      subtitle={name}
      onClose={onClose}
      footer={<><Button onClick={onClose}>Keep it</Button><Button variant="danger" loading={busy} onClick={onConfirm}>{clear ? "Clear data" : "Delete"}</Button></>}
    >
      <div className={s.panel}>
        <dl className={s.facts}>
          {clear ? (
            <>
              <div><dt>Removed</dt><dd>The copied records, the values, the connection secrets and the bridge token</dd></div>
              <div><dt>Kept</dt><dd>Runs and totals, as proof</dd></div>
            </>
          ) : (
            <>
              <div><dt>Removed</dt><dd>The migration with its records, runs and totals</dd></div>
              <div><dt>Kept</dt><dd>Nothing. The old and the new system are not touched</dd></div>
            </>
          )}
        </dl>
        <div className={`${s.note} ${s.note_warn}`}><span>This cannot be undone.</span></div>
        {error ? <div className={`${s.note} ${s.note_bad}`} role="alert"><span>{error}</span></div> : null}
      </div>
    </SidePanel>
  );
}

const PANEL_TITLE: Record<PanelKind, string> = { status: "Status", companies: "Companies", data: "Data", history: "History" };

export default function ProjectScreen({ id }: { id: string }) {
  const router = useRouter();
  const project = useProject(id);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [canSign, setCanSign] = useState(false);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const menuRef = useRef<HTMLSpanElement>(null);
  const { view } = project;

  const openPanel = useCallback((p: Panel) => {
    opener.current = typeof document !== "undefined" && document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setConfirmError(null);
    setPanel(p);
  }, []);
  // Focus goes back to what opened the panel; a menu entry is gone by then, so its menu button stands in, then the title.
  const closePanel = useCallback(() => {
    setPanel(null);
    const from = opener.current;
    const target = from?.isConnected ? from : menuRef.current?.querySelector<HTMLElement>("button") ?? document.querySelector<HTMLElement>("[data-mig-title]");
    window.setTimeout(() => target?.focus(), 0);
  }, []);

  const lastRun = view?.runs.reduce<ProjectView["runs"][number] | null>((a, r) => (!a || r.no > a.no ? r : a), null) ?? null;
  // The next step is part of the key: a total ticked by hand changes whether the sign-off is possible.
  const signKey = `${lastRun?.id ?? ""}|${lastRun?.status ?? ""}|${view?.project.stage ?? ""}|${view?.next.title ?? ""}`;
  const inHistory = panel?.kind === "history";
  useEffect(() => {
    if (!inHistory || !view) return;
    let alive = true;
    api.totals(id).then((t) => { if (alive) setCanSign(t.can_sign); }).catch(() => { if (alive) setCanSign(false); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, inHistory, signKey]);

  const act = useCallback((action: string) => {
    const [kind, x, y] = action.split(":");
    if (kind === "tab") { if (x !== "modules") openPanel({ kind: PANEL_OF[x] ?? "status" }); }
    else if (kind === "object" && (OBJECT_IDS as readonly string[]).includes(x)) router.push(paths.object(id, x as ObjectId, y));
    else if (kind === "connect" && (ROLES as string[]).includes(x)) openPanel({ kind: "connect", role: x as SystemRole });
    else if (action === "bridge") openPanel({ kind: "bridge" });
    else if (action === "upload") openPanel({ kind: "data" });
    else if (action === "final") openPanel({ kind: "final" });
    else if (action === "details") openPanel({ kind: "details" });
    else if (action === "clear" || action === "delete") openPanel({ kind: action });
    else if (isServerAction(action)) void project.act(action).then((ok) => { if (ok && (action === "run" || action === "runs")) openPanel({ kind: "history" }); });
  }, [id, openPanel, project, router]);

  if (!view) {
    return <ProjectGate state={project.loading ? "loading" : project.needsUpdate ? "update" : "error"} message={project.error} onRetry={() => void project.reload()} />;
  }

  const stage = view.project.stage;
  const open = stage !== "live" && stage !== "cleared";
  const idle = !view.activity;
  const primary = primaryFor(view);
  const menu = (
    <span ref={menuRef}>
      <MoreMenu label="More" items={[
        { label: "Status", onSelect: () => openPanel({ kind: "status" }) },
        { label: "Companies", onSelect: () => openPanel({ kind: "companies" }) },
        { label: "Data", onSelect: () => openPanel({ kind: "data" }) },
        { label: "History", onSelect: () => openPanel({ kind: "history" }) },
        { label: "", divider: true },
        { label: "Old system connection", onSelect: () => act("connect:source"), hidden: view.project.access !== "online" },
        { label: "New system connection", onSelect: () => act("connect:target_test") },
        { label: "Production connection (final load only)", onSelect: () => act("connect:target_live"), hidden: stage !== "signed_off" },
        { label: "Bridge to the old database", onSelect: () => act("bridge"), hidden: view.project.access !== "bridge" },
        { label: "Name, day and accounts", onSelect: () => openPanel({ kind: "details" }), hidden: stage === "cleared" },
        { label: "", divider: true },
        { label: "Start test run", onSelect: () => act("run"), hidden: !open || !idle || primary?.action === "run" },
        { label: "Read the old system again", onSelect: () => act("read"), hidden: !open || !idle || view.project.access === "files" },
        { label: "Check again", onSelect: () => act("check"), hidden: !open || !idle },
        { label: "Stop the work", onSelect: () => act("stop"), hidden: idle },
        { label: "", divider: true },
        { label: "Clear data", danger: true, onSelect: () => act("clear"), hidden: stage === "cleared" || !idle },
        { label: "Delete", danger: true, onSelect: () => act("delete"), hidden: !idle },
      ]} />
    </span>
  );

  const confirm = async (kind: "clear" | "delete") => {
    setConfirmBusy(true);
    setConfirmError(null);
    try {
      if (kind === "delete") {
        await api.deleteProject(id);
        router.push(paths.list);
        return;
      }
      project.setView(await api.action(id, "clear"));
      closePanel();
    } catch (e) {
      setConfirmError(errorText(e));
    } finally {
      setConfirmBusy(false);
    }
  };

  const tabProps: TabProps = { id, view, act, reload: project.reload, setView: project.setView };
  const kind = panel?.kind;
  const sign = view.project.stage === "signed_off" ? { label: "Start final load", action: "final" } : { label: "Sign off", action: "sign" };
  return (
    <>
      <ProjectFrame view={view} primary={primary} busy={project.busy} menu={menu} problem={project.problem} onDismiss={project.clearProblem} onAct={act}>
        <ModulesTab id={id} onOpenConnection={() => act("connect:target_test")} />
      </ProjectFrame>
      {kind === "status" || kind === "companies" || kind === "data" ? (
        <SidePanel title={PANEL_TITLE[kind]} subtitle={view.project.name} onClose={closePanel}>
          {kind === "status" ? <Overview {...tabProps} /> : null}
          {kind === "companies" ? <Companies {...tabProps} /> : null}
          {kind === "data" ? <DataTab {...tabProps} /> : null}
        </SidePanel>
      ) : null}
      {kind === "history" ? (
        <SidePanel
          title="History" subtitle={view.project.name} onClose={closePanel}
          footer={open && idle && (stage === "testing" || stage === "signed_off") ? <Button variant="primary" loading={project.busy === sign.action} disabled={(sign.action === "sign" && !canSign) || !!project.busy} onClick={() => act(sign.action)}>{sign.label}</Button> : undefined}
        >
          <RunsTab {...tabProps} />
          <TotalsTab {...tabProps} />
        </SidePanel>
      ) : null}
      {panel?.kind === "connect" ? <ConnectPanel id={id} role={panel.role} view={view} onClose={closePanel} onChanged={project.reload} /> : null}
      {panel?.kind === "bridge" ? <BridgePanel id={id} view={view} onClose={closePanel} onChanged={project.reload} /> : null}
      {panel?.kind === "details" ? <DetailsPanel id={id} view={view} onClose={closePanel} onSaved={project.reload} /> : null}
      {panel?.kind === "final" ? (
        <FinalPanel
          view={view} busy={project.busy === "final"} error={project.problem} onClose={closePanel}
          onConnect={() => setPanel({ kind: "connect", role: "target_live" })}
          onStart={() => void project.act("final").then((ok) => { if (ok) openPanel({ kind: "history" }); })}
        />
      ) : null}
      {panel?.kind === "clear" || panel?.kind === "delete" ? (
        <ConfirmPanel kind={panel.kind} name={view.project.name} busy={confirmBusy} error={confirmError} onClose={closePanel} onConfirm={() => void confirm(panel.kind)} />
      ) : null}
    </>
  );
}
