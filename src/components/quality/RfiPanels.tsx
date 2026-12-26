"use client";

import { useState } from "react";
import Button from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import SidePanel from "@/components/ui/SidePanel";
import TopAlert from "@/components/ui/TopAlert";
import { QUALITY_TIPS } from "@/lib/quality/tips";
import type { Rfi, RfiCode } from "@/lib/quality/types";
import type { QualityCheck } from "@/lib/types";
import { send } from "./shared";
import css from "./Quality.module.css";

export function RfiSendPanel({ check, pieces, onClose, onDone, onFail }: {
  check: QualityCheck; pieces: string[]; onClose: () => void; onDone: (message: string, rfi: Rfi) => Promise<void>; onFail: () => void;
}) {
  const [f, setF] = useState({
    to: check.rfi?.to.join(", ") ?? "", to_name: check.rfi?.to_name ?? "", no: check.rfi?.no ?? `RFI-${(check.ref ?? "").replace(/\D/g, "")}`,
    discipline: check.rfi?.discipline ?? "", work: check.rfi?.work ?? [check.template_name, pieces.join(", ")].filter(Boolean).join(": "),
    inspection_at: check.rfi?.inspection_at ?? "", location: check.rfi?.location ?? check.place_label ?? "", reference_docs: check.rfi?.reference_docs ?? "",
  });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");

  async function go() {
    setBusy(true); setProblem("");
    const r = await send<{ no: string; sentTo: string; rfi: Rfi }>(`/api/quality/checks/${check.id}/rfi`, "POST", Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v || null])));
    setBusy(false);
    if (!r.ok) { setProblem(r.error); onFail(); return; }
    await onDone(`${r.data.no} sent to ${r.data.sentTo}`, r.data.rfi);
  }
  const input = (label: string, key: keyof typeof f, type = "text", required = false, info?: string) => (
    <Field label={label} required={required} info={info}>
      <input type={type} className={`bpm-input ${css.input}`} value={f[key]} onChange={(e) => setF({ ...f, [key]: e.target.value })} data-guide={`quality.rfi.${key}`} />
    </Field>
  );
  return (
    <SidePanel title="Request customer inspection" onClose={onClose} actions={<Button size="sm" variant="primary" loading={busy} onClick={() => void go()} data-guide="quality.rfi.send">Send</Button>}>
      <div className="bpm-tap">
        <TopAlert message={problem} />
        {input("To", "to", "text", true, QUALITY_TIPS.rfiTo)}
        {input("Name", "to_name")}
        {input("RFI no.", "no")}
        {input("Discipline", "discipline")}
        <Field label="What is to be inspected" required><textarea className="bpm-input" rows={3} value={f.work} maxLength={1000} onChange={(e) => setF({ ...f, work: e.target.value })} data-guide="quality.rfi.work" /></Field>
        {input("Inspection date and time", "inspection_at", "datetime-local")}
        {input("Location", "location")}
        {input("Reference documents", "reference_docs")}
      </div>
    </SidePanel>
  );
}

export function RfiAnswerPanel({ checkId, codes, onClose, onDone }: { checkId: string; codes: RfiCode[]; onClose: () => void; onDone: () => Promise<void> }) {
  const [code, setCode] = useState("");
  const [f, setF] = useState({ comment: "", name: "", position: "", date: new Date().toLocaleDateString("en-CA") });
  const [proof, setProof] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");

  async function go() {
    setBusy(true); setProblem("");
    const form = new FormData();
    form.append("payload", JSON.stringify({ code, ...f }));
    if (proof) form.append("proof", proof);
    const r = await send(`/api/quality/checks/${checkId}/rfi`, "PATCH", form);
    setBusy(false);
    if (!r.ok) { setProblem(r.error); return; }
    await onDone();
  }
  const input = (label: string, key: keyof typeof f, type = "text") => (
    <Field label={label}><input type={type} className={`bpm-input ${css.input}`} value={f[key]} onChange={(e) => setF({ ...f, [key]: e.target.value })} data-guide={`quality.rfi.${key}`} /></Field>
  );
  return (
    <SidePanel title="Customer answer" onClose={onClose} actions={<Button size="sm" variant="primary" loading={busy} disabled={!code} onClick={() => void go()} data-guide="quality.rfi.record">Record</Button>}>
      <div className="bpm-tap">
        <TopAlert message={problem} />
        <Field label="Code" required>
          <div className={css.chips} role="group" aria-label="Code">
            {codes.map((c) => <button key={c.code} type="button" className={css.chip} aria-pressed={code === c.code} onClick={() => setCode(c.code)}>{c.code} · {c.label}</button>)}
          </div>
        </Field>
        <Field label="Comment"><textarea className="bpm-input" rows={3} value={f.comment} maxLength={2000} onChange={(e) => setF({ ...f, comment: e.target.value })} /></Field>
        {input("Name", "name")}
        {input("Position", "position")}
        {input("Date", "date", "date")}
        <Field label="Proof"><input type="file" accept="image/*,application/pdf" onChange={(e) => setProof(e.target.files?.[0] ?? null)} style={{ minHeight: 44 }} /></Field>
      </div>
    </SidePanel>
  );
}
