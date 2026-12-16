"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Button from "@/components/ui/Button";
import InfoTip from "@/components/ui/InfoTip";
import SidePanel from "@/components/ui/SidePanel";
import { useFeel } from "@/components/FeelProvider";
import { FLOW_TIPS } from "@/lib/contractProjects/flowTips";
import D365ProjectPicker from "@/components/contractProjects/D365ProjectPicker";
import s from "./Flow.module.css";

// The D365 project of this project: its number, or "Link it", which opens the live list. One control, used in the header, on Item requirements and
// on Details; who may link is decided by the server (a workspace admin or the project manager).

export default function FlowD365Project({ projectId, linked, canLink, as = "link" }: { projectId: string; linked: string | null; canLink: boolean; as?: "link" | "button" | "row" }) {
  const router = useRouter();
  const { toast, confirm } = useFeel();
  const [open, setOpen] = useState(false);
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
      {as === "button" ? <Button size="sm" onClick={() => setOpen(true)} data-guide="flow.d365.link" style={{ minHeight: 40 }}>Link D365 project</Button>
        : as === "row" ? <span style={{ display: "inline-flex", alignItems: "center", gap: 12, minHeight: 44 }}>{linked ?? <span className={s.muted}>Not linked</span>}<button type="button" className={s.linkBtn} onClick={() => setOpen(true)}>{linked ? "Change" : "Link it"}</button></span>
        : <button type="button" className={s.linkBtn} onClick={() => setOpen(true)} data-guide="flow.d365.link" aria-label={linked ? `D365 project ${linked}, change` : "Link the D365 project"}>{linked ?? "Link it"}</button>}
      {open && (
        <SidePanel title="D365 project" onClose={() => { if (!busy) setOpen(false); }} subtitle={<InfoTip label="D365 project">{FLOW_TIPS.d365}</InfoTip>}
          actions={linked ? <Button variant="quiet" loading={busy} onClick={() => void put(null)} style={{ minHeight: 44 }}>Unlink</Button> : undefined}>
          <div className={s.form}>
            {error && <div role="alert" className={s.error}>{error}</div>}
            <D365ProjectPicker url={`/api/contract-projects/${projectId}/d365-project`} picked={linked} busy={busy} onPick={(h) => void put(h.id)} />
          </div>
        </SidePanel>
      )}
    </>
  );
}
