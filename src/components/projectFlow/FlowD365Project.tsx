"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Button from "@/components/ui/Button";
import InfoTip from "@/components/ui/InfoTip";
import SidePanel from "@/components/ui/SidePanel";
import { useFeel } from "@/components/FeelProvider";
import { FLOW_TIPS } from "@/lib/contractProjects/flowTips";
import D365ProjectPicker from "@/components/contractProjects/D365ProjectPicker";
import FlowD365Create from "./FlowD365Create";
import s from "./Flow.module.css";

// The D365 project of this project: its number, or "Send to D365", which makes it there (or links one that exists). One control: header, Item requirements,
// Details; who may link is decided by the server (a workspace admin or the project manager).

export default function FlowD365Project({ projectId, linked, canLink, canCreate = false, as = "link" }: { projectId: string; linked: string | null; canLink: boolean; canCreate?: boolean; as?: "link" | "button" | "row" | "primary" }) {
  const router = useRouter();
  const { toast, confirm } = useFeel();
  const [open, setOpen] = useState(false);
  // The page is refreshed when the panel closes, not before: the button that opened it goes away once the project is linked, and the list of what was made with it.
  const [creating, setCreating] = useState(false);
  const [pick, setPick] = useState(false);
  const [made, setMade] = useState(false);
  const close = () => { if (busy) return; setOpen(false); if (made) { setMade(false); router.refresh(); } };
  const show = () => { setCreating(canCreate && !linked); setPick(false); setError(""); setOpen(true); };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function put(id: string | null) {
    if (id === null && !(await confirm({ title: `Unlink D365 project ${linked}?`, body: "Item requirements cannot be sent until a project is linked again. Nothing changes in D365.", confirmLabel: "Unlink" }))) return;
    setBusy(true); setError("");
    const r = await fetch(`/api/contract-projects/${projectId}/d365-project`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ project_id: id }) }).catch(() => null);
    const j = (await r?.json().catch(() => null)) as { error?: string } | null;
    setBusy(false);
    if (!r?.ok) { setError(j?.error ?? "Could not save. Try again."); return; }
    setOpen(false);
    toast({ text: id ? `Linked to ${id}` : "Unlinked", tone: "success" });
    router.refresh();
  }

  if (!canLink) return <>{linked ?? (as === "link" ? "Not linked" : as === "row" ? <span className={s.muted}>Not linked</span> : null)}</>;
  return (
    <>
      {as === "primary" ? <Button variant="primary" onClick={show} data-guide="flow.d365.send">Send to D365</Button>
        : as === "button" ? <Button size="sm" onClick={show} data-guide="flow.d365.link" style={{ minHeight: 40 }}>{canCreate ? "Send to D365" : "Link D365 project"}</Button>
        : as === "row" ? <span style={{ display: "inline-flex", alignItems: "center", gap: 12, minHeight: 44 }}>{linked ?? <span className={s.muted}>Not linked</span>}<button type="button" className={s.linkBtn} onClick={show}>{linked ? "Change" : canCreate ? "Send to D365" : "Link it"}</button></span>
        : <button type="button" className={s.linkBtn} onClick={show} data-guide="flow.d365.link" aria-label={linked ? `D365 project ${linked}, change` : "Link the D365 project"}>{linked ?? (canCreate ? "Not there yet" : "Link it")}</button>}
      {open && (
        <SidePanel title={creating ? "Send to D365" : "D365 project"} onClose={close} subtitle={<InfoTip label="D365 project">{FLOW_TIPS.d365}</InfoTip>}
          actions={linked && !creating ? <Button variant="quiet" loading={busy} onClick={() => void put(null)} style={{ minHeight: 44 }}>Unlink</Button> : undefined}>
          <div className={s.form}>
            {error && <div role="alert" className={s.error}>{error}</div>}
            {creating && <FlowD365Create projectId={projectId} linked={linked} onBusy={setBusy} onDone={() => setMade(true)} />}
            {creating && !pick && !made && !linked && <div><button type="button" className={s.linkBtn} disabled={busy} style={{ minHeight: 44 }} onClick={() => setPick(true)}>It is already in D365</button></div>}
            {(!creating || (pick && !made && !linked)) && <D365ProjectPicker url={`/api/contract-projects/${projectId}/d365-project`} picked={linked} busy={busy} onPick={(h) => void put(h.id)} />}
          </div>
        </SidePanel>
      )}
    </>
  );
}
