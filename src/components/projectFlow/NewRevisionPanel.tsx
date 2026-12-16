"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Button, { type ButtonVariant } from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import InfoTip from "@/components/ui/InfoTip";
import { Input, Textarea } from "@/components/ui/Input";
import SidePanel from "@/components/ui/SidePanel";
import { useFeel } from "@/components/FeelProvider";
import { call } from "@/components/drawings/api";
import { ROUTES } from "@/lib/constants";
import { FLOW_TIPS } from "@/lib/contractProjects/flowTips";
import s from "./Flow.module.css";

/** Starts the next revision. The one that is open now is kept and marked as replaced; the new file is uploaded on the Lines tab. */
export default function NewRevisionPanel({ drawingId, current, onClose }: { drawingId: string; current: string | null; onClose: () => void }) {
  const router = useRouter();
  const { toast } = useFeel();
  const [label, setLabel] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function go() {
    setBusy(true); setError("");
    const r = await call<{ rev_label?: string }>(`/api/drawings/${drawingId}/revisions`, "POST", { rev_label: label.trim() || undefined, notes: notes.trim() || undefined });
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    toast({ text: "Revision started. Upload its file.", tone: "success" });
    onClose();
    router.push(`${ROUTES.drawing(drawingId)}?tab=extract`);
    router.refresh();
  }
  return (
    <SidePanel title="New revision" subtitle={<InfoTip label="New revision">{FLOW_TIPS.newRevision}</InfoTip>} onClose={() => { if (!busy) onClose(); }}
      actions={<Button variant="primary" loading={busy} onClick={() => void go()} data-guide="drawings.new_revision.start" style={{ minHeight: 44 }}>Start</Button>}>
      <div className={s.form}>
        {error && <div role="alert" className={s.error}>{error}</div>}
        <Field label="Revision" style={{ marginBottom: 0 }}><Input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={20} placeholder={current ? `The next after ${current}` : "The first one"} /></Field>
        <Field label="What changed" style={{ marginBottom: 0 }}><Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} maxLength={2000} /></Field>
      </div>
    </SidePanel>
  );
}

export function NewRevisionButton({ drawingId, current, label = "New revision", variant = "primary", size = "md" }: { drawingId: string; current: string | null; label?: string; variant?: ButtonVariant; size?: "sm" | "md" }) {
  const [open, setOpen] = useState(false);
  return <><Button variant={variant} size={size} onClick={() => setOpen(true)} data-guide="drawings.new_revision" style={{ minHeight: 40 }}>{label}</Button>{open && <NewRevisionPanel drawingId={drawingId} current={current} onClose={() => setOpen(false)} />}</>;
}
