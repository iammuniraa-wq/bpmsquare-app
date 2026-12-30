"use client";

// The side panels the "⋯" menu of the building opens. The same panels as the old project screen, unchanged; only the way they are reached is new.
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { SystemRole } from "../contract";
import { Button, SidePanel } from "../host/ui";
import { api, errorText, paths, type ProjectState, type TabProps } from "./api";
import BridgePanel from "./BridgePanel";
import { FilesList } from "./BuildingFiles";
import Companies from "./Companies";
import ConnectPanel from "./ConnectPanel";
import DataTab from "./DataTab";
import FinalPanel from "./FinalPanel";
import RunsTab from "./RunsTab";
import TotalsTab from "./TotalsTab";
import Overview from "./Overview";
import { ConfirmPanel, DetailsPanel, type Panel } from "./ProjectScreen";

const TITLE = { status: "Status", companies: "Companies", data: "Files", history: "History" } as const;

export type PanelsApi = { panel: Panel | null; open: (p: Panel) => void; close: () => void; node: React.ReactNode };

/** Which system to open when a card says "open the connection": the first one that is not connected. */
export function connectionRole(project: ProjectState["view"]): SystemRole {
  if (!project) return "target_test";
  const status = (r: SystemRole) => project.systems.find((x) => x.role === r)?.status ?? null;
  if (project.project.access === "online" && status("source") !== "ok") return "source";
  return "target_test";
}

export function useBuildingPanels(id: string, project: ProjectState, onChanged: () => void): PanelsApi {
  const router = useRouter();
  const [panel, setPanel] = useState<Panel | null>(null);
  const [canSign, setCanSign] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const { view } = project;

  const open = useCallback((p: Panel) => {
    opener.current = typeof document !== "undefined" && document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setError(null);
    setPanel(p);
  }, []);
  const close = useCallback(() => {
    setPanel(null);
    const from = opener.current;
    const target = from?.isConnected ? from : document.querySelector<HTMLElement>("[data-mig-title]");
    window.setTimeout(() => target?.focus(), 0);
    onChanged();
  }, [onChanged]);

  const lastRun = view?.runs.reduce<(typeof view.runs)[number] | null>((a, r) => (!a || r.no > a.no ? r : a), null) ?? null;
  const signKey = `${lastRun?.id ?? ""}|${lastRun?.status ?? ""}|${view?.project.stage ?? ""}|${view?.next.title ?? ""}`;
  const inHistory = panel?.kind === "history";
  useEffect(() => {
    if (!inHistory || !view) return;
    let alive = true;
    api.totals(id).then((t) => { if (alive) setCanSign(t.can_sign); }).catch(() => { if (alive) setCanSign(false); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, inHistory, signKey]);

  if (!view || !panel) return { panel, open, close, node: null };
  const tabProps: TabProps = { id, view, act: () => undefined, reload: project.reload, setView: project.setView };
  const stage = view.project.stage;
  // A copy reads D365 itself: the old data table (one row per kind of data, each "Not read") says nothing there.
  const copy = (view.project.options.start ?? (view.project.kind === "copy" ? "copy" : "move")) === "copy";
  const idle = !view.activity;
  const sign = stage === "signed_off" ? { label: "Start final load", action: "final" } : { label: "Sign off", action: "sign" };
  const confirm = async (kind: "clear" | "delete") => {
    setBusy(true);
    setError(null);
    try {
      if (kind === "delete") { await api.deleteProject(id); router.push(paths.list); return; }
      project.setView(await api.action(id, "clear"));
      close();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  let node: React.ReactNode = null;
  if (panel.kind === "status" || panel.kind === "companies" || panel.kind === "data") {
    node = (
      <SidePanel title={TITLE[panel.kind]} subtitle={view.project.name} onClose={close}>
        {panel.kind === "status" ? <Overview {...tabProps} /> : null}
        {panel.kind === "companies" ? <Companies {...tabProps} /> : null}
        {panel.kind === "data" ? <FilesList id={id} onUpdate={() => void project.reload()} /> : null}
        {panel.kind === "data" && !copy ? <DataTab {...tabProps} /> : null}
      </SidePanel>
    );
  } else if (panel.kind === "history") {
    node = (
      <SidePanel
        title="History" subtitle={view.project.name} onClose={close}
        footer={idle && (stage === "testing" || stage === "signed_off")
          ? <Button variant="primary" loading={project.busy === sign.action} disabled={(sign.action === "sign" && !canSign) || !!project.busy} onClick={() => void project.act(sign.action)}>{sign.label}</Button>
          : undefined}
      >
        <RunsTab {...tabProps} />
        <TotalsTab {...tabProps} />
      </SidePanel>
    );
  } else if (panel.kind === "connect") node = <ConnectPanel id={id} role={panel.role} view={view} onClose={close} onChanged={project.reload} />;
  else if (panel.kind === "bridge") node = <BridgePanel id={id} view={view} onClose={close} onChanged={project.reload} />;
  else if (panel.kind === "details") node = <DetailsPanel id={id} view={view} onClose={close} onSaved={project.reload} />;
  else if (panel.kind === "final") {
    node = (
      <FinalPanel
        view={view} busy={project.busy === "final"} error={project.problem} onClose={close}
        onConnect={() => setPanel({ kind: "connect", role: "target_live" })}
        onStart={() => void project.act("final").then((ok) => { if (ok) open({ kind: "history" }); })}
      />
    );
  } else if (panel.kind === "clear" || panel.kind === "delete") {
    node = <ConfirmPanel kind={panel.kind} name={view.project.name} busy={busy} error={error} onClose={close} onConfirm={() => void confirm(panel.kind as "clear" | "delete")} />;
  }
  return { panel, open, close, node };
}
