"use client";

import { useEffect, useState } from "react";
import type { ProjectView } from "../contract";
import { Button, InfoTip, SidePanel } from "../host/ui";
import { api, errorText } from "./api";
import { when } from "./words";
import { TIPS } from "./tips";
import s from "./migration.module.css";

// The file name the download arrives with, and the two parameters the program takes (bridge/script.ts). The token is not part of the command:
// the program asks for it with a hidden prompt, so it never lands in the shell history.
export const BRIDGE_COMMAND = "powershell -ExecutionPolicy Bypass -File .\\migration-bridge.ps1 -Server YOUR-SQL-SERVER -Database YOUR-DATABASE";
const WATCH_MS = 5000;

export function bridgeStatus(bridge: ProjectView["bridge"]): { ok: boolean; text: string } {
  if (bridge?.connected) return { ok: true, text: `Connected${bridge.machine ? ` from ${bridge.machine}` : ""}` };
  if (bridge?.last_seen_at) return { ok: false, text: `Not connected. Last seen ${when(bridge.last_seen_at)}${bridge.machine ? ` on ${bridge.machine}` : ""}` };
  return { ok: false, text: bridge ? "Waiting for the program to call in" : "No token yet" };
}

/** The bridge: download the program, make a token (shown once), run one command; the panel says when the program has called in. */
export default function BridgePanel({ id, view, onClose, onChanged }: { id: string; view: ProjectView; onClose: () => void; onChanged: () => Promise<void> }) {
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<"token" | "command" | null>(null);
  const [ask, setAsk] = useState(false);
  const [askOff, setAskOff] = useState(false);
  const connected = !!view.bridge?.connected;
  const status = bridgeStatus(view.bridge);

  useEffect(() => {
    if (connected || !view.bridge) return;
    const timer = window.setInterval(() => { if (document.visibilityState !== "hidden") void onChanged(); }, WATCH_MS);
    return () => window.clearInterval(timer);
  }, [connected, view.bridge, onChanged]);

  const make = async () => {
    setBusy(true);
    setError(null);
    setAsk(false);
    try {
      setToken((await api.newBridgeToken(id)).token);
      await onChanged();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const switchOff = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.revokeBridge(id);
      setToken(null);
      setAskOff(false);
      await onChanged();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const copy = async (what: "token" | "command", text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
    } catch {
      setError("Copying did not work. Select the text and copy it yourself.");
    }
  };

  return (
    <SidePanel title="Bridge on your server" onClose={onClose}>
      <div className={s.panel}>
        <div className={`${s.note} ${status.ok ? s.note_ok : s.note_neutral}`} role="status"><span><b>{status.text}</b></span></div>
        {error ? <div className={`${s.note} ${s.note_bad}`} role="alert"><span>{error}</span></div> : null}
        <ol className={s.steps}>
          <li>
            <div>
              <b>Download the program<InfoTip label="Download the program">{TIPS.bridge}</InfoTip></b>
              <Button href={api.bridgeProgramUrl(id)} download>Download</Button>
            </div>
          </li>
          <li>
            <div>
              <b>Make a token<InfoTip label="Make a token">{TIPS.bridgeKey}</InfoTip></b>
              {token ? (
                <>
                  <code className={s.code} aria-label="Token">{token}</code>
                  <Button size="sm" onClick={() => void copy("token", token)}>{copied === "token" ? "Copied" : "Copy the token"}</Button>
                </>
              ) : ask ? (
                <div className={`${s.note} ${s.note_warn}`} role="alert">
                  <span>The token in use stops working, and the program must be started again with the new one.</span>
                  <div className={s.r}><Button size="sm" onClick={() => setAsk(false)}>Keep it</Button><Button size="sm" variant="danger" loading={busy} onClick={() => void make()}>Replace the token</Button></div>
                </div>
              ) : (
                <Button variant={view.bridge ? "secondary" : "primary"} loading={busy} onClick={() => (view.bridge ? setAsk(true) : void make())}>{view.bridge ? "Make a new token" : "Make a token"}</Button>
              )}
            </div>
          </li>
          <li>
            <div>
              <b>Run it on your server<InfoTip label="Run it on your server">{TIPS.bridgeRun}</InfoTip></b>
              <code className={s.code} aria-label="Command">{BRIDGE_COMMAND}</code>
              <Button size="sm" onClick={() => void copy("command", BRIDGE_COMMAND)}>{copied === "command" ? "Copied" : "Copy the command"}</Button>
            </div>
          </li>
        </ol>
        {view.bridge ? (askOff ? (
          <div className={`${s.note} ${s.note_warn}`} role="alert">
            <span>The program on your server is refused until you make a new token.</span>
            <div className={s.r}><Button size="sm" onClick={() => setAskOff(false)}>Keep it</Button><Button size="sm" variant="danger" loading={busy} onClick={() => void switchOff()}>Switch off</Button></div>
          </div>
        ) : <Button size="sm" onClick={() => setAskOff(true)}>Switch the token off</Button>) : null}
      </div>
    </SidePanel>
  );
}
