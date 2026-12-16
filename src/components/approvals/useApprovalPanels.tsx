"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Button from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import { Input, Select, Textarea } from "@/components/ui/Input";
import SidePanel from "@/components/ui/SidePanel";
import { useFeel } from "@/components/FeelProvider";
import { RECORD_VIAS, VIA_LABEL, type ApprovalTarget } from "@/lib/recordApprovals/rules";
import s from "@/components/projectFlow/Flow.module.css";

// The two approval panels (ask a colleague; write down an answer that came outside the app) and the withdraw, for any record that has them. The
// "..." menu and the banner both open them through this hook, so there is one set of words and one set of rules.

type Member = { user_id: string; name: string | null; email: string | null };
type People = { members: Member[]; me: string; today: string };
export type ApprovalRecord = { type: ApprovalTarget; id: string; /** "DWG-14 Rev. B", or the estimate's number. */ name: string };
const OTHER = "other";
const nameOf = (m: Member) => m.name ?? m.email ?? "A colleague";

async function send(body: FormData | Record<string, unknown>): Promise<{ ok: boolean; json: { error?: string; told?: boolean } }> {
  const form = body instanceof FormData;
  const r = await fetch("/api/approvals", { method: "POST", headers: form ? undefined : { "Content-Type": "application/json" }, body: form ? body : JSON.stringify(body) }).catch(() => null);
  return { ok: !!r?.ok, json: ((await r?.json().catch(() => null)) ?? {}) as { error?: string; told?: boolean } };
}

export function useApprovalPanels(record: ApprovalRecord): { open: (kind: "ask" | "record") => void; withdraw: () => Promise<void>; node: React.ReactNode } {
  const router = useRouter();
  const { toast, confirm } = useFeel();
  const [kind, setKind] = useState<"ask" | "record" | null>(null);
  const done = (text: string) => { setKind(null); toast({ text, tone: "success" }); router.refresh(); };

  async function withdraw() {
    if (!(await confirm({ title: "Withdraw the request?", body: `${record.name} can go on without an approval after that.`, confirmLabel: "Withdraw" }))) return;
    const r = await send({ object_type: record.type, object_id: record.id, action: "withdraw" });
    if (!r.ok) { toast({ text: r.json.error ?? "It could not be withdrawn. Try again.", tone: "error" }); return; }
    done("Request withdrawn");
  }
  const close = () => setKind(null);
  const node = kind === "ask" ? <AskPanel record={record} onClose={close} onDone={done} /> : kind === "record" ? <RecordPanel record={record} onClose={close} onDone={done} /> : null;
  return { open: setKind, withdraw, node };
}

function usePeople(record: ApprovalRecord): { people: People | null; failed: string } {
  const [people, setPeople] = useState<People | null>(null);
  const [failed, setFailed] = useState("");
  useEffect(() => {
    let live = true;
    fetch(`/api/approvals?object_type=${record.type}&object_id=${record.id}`, { cache: "no-store" })
      .then(async (r) => { const j = await r.json(); if (!live) return; if (r.ok) setPeople(j as People); else setFailed((j as { error?: string }).error ?? "The people could not be read."); })
      .catch(() => { if (live) setFailed("The people could not be read. Close this and try again."); });
    return () => { live = false; };
  }, [record.type, record.id]);
  return { people, failed };
}

type PanelProps = { record: ApprovalRecord; onClose: () => void; onDone: (text: string) => void };

function AskPanel({ record, onClose, onDone }: PanelProps) {
  const { people, failed } = usePeople(record);
  const [who, setWho] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function go() {
    setBusy(true); setError("");
    const r = await send({ object_type: record.type, object_id: record.id, action: "ask", asked_of: who, note });
    setBusy(false);
    if (!r.ok) { setError(r.json.error ?? "It could not be sent. Try again."); return; }
    onDone(r.json.told ? "Sent for approval" : "Sent to the inbox. The email could not be sent.");
  }
  return (
    <SidePanel title="Ask for approval" subtitle={record.name} onClose={() => { if (!busy) onClose(); }}
      actions={<Button variant="primary" loading={busy} disabled={!who || busy} onClick={() => void go()} data-guide="approval.send" style={{ minHeight: 44 }}>Send</Button>}>
      <div className={s.form}>
        {(error || failed) && <div role="alert" className={s.error}>{error || failed}</div>}
        <Field label="Who approves" info="They get an email and an inbox message with Approve and Reject." guide="approval.who" style={{ marginBottom: 0 }}>
          <Select value={who} onChange={(e) => setWho(e.target.value)} disabled={!people}>
            <option value="">{people ? "Choose a person" : "Loading…"}</option>
            {people?.members.filter((m) => m.user_id !== people.me).map((m) => <option key={m.user_id} value={m.user_id}>{nameOf(m)}</option>)}
          </Select>
        </Field>
        <Field label="Note" style={{ marginBottom: 0 }}><Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={1000} placeholder="What should they look at?" /></Field>
      </div>
    </SidePanel>
  );
}

function RecordPanel({ record, onClose, onDone }: PanelProps) {
  const { people, failed } = usePeople(record);
  const [f, setF] = useState({ who: "", name: "", via: "", on: "", answer: "approved", comment: "" });
  const [proof, setProof] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { if (people) setF((x) => ({ ...x, on: x.on || people.today })); }, [people]);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF((x) => ({ ...x, [k]: e.target.value }));
  const no = f.answer === "rejected";
  const ready = (f.who === OTHER ? !!f.name.trim() : !!f.who) && !!f.via && !!f.on && (!no || !!f.comment.trim());

  async function go() {
    setBusy(true); setError("");
    const b = new FormData();
    b.set("object_type", record.type); b.set("object_id", record.id); b.set("action", "record");
    if (f.who === OTHER) b.set("name", f.name); else b.set("member_id", f.who);
    b.set("via", f.via); b.set("on", f.on); b.set("answer", f.answer); b.set("comment", f.comment);
    if (proof) b.set("proof", proof);
    const r = await send(b);
    setBusy(false);
    if (!r.ok) { setError(r.json.error ?? "It could not be saved. Try again."); return; }
    onDone(no ? "Rejection recorded" : "Approval recorded");
  }
  return (
    <SidePanel title="Record approval" subtitle={record.name} onClose={() => { if (!busy) onClose(); }}
      actions={<Button variant="primary" loading={busy} disabled={!ready || busy} onClick={() => void go()} data-guide="approval.record.save" style={{ minHeight: 44 }}>Save</Button>}>
      <div className={s.form}>
        {(error || failed) && <div role="alert" className={s.error}>{error || failed}</div>}
        <Field label="Answer" style={{ marginBottom: 0 }}><Select value={f.answer} onChange={set("answer")}><option value="approved">Approved</option><option value="rejected">Rejected</option></Select></Field>
        <Field label="Whose answer" info="It is shown as their answer, recorded by you." guide="approval.record.who" style={{ marginBottom: 0 }}>
          <Select value={f.who} onChange={set("who")} disabled={!people}>
            <option value="">{people ? "Choose a person" : "Loading…"}</option>
            {people?.members.map((m) => <option key={m.user_id} value={m.user_id}>{nameOf(m)}</option>)}
            <option value={OTHER}>Someone without a login</option>
          </Select>
        </Field>
        {f.who === OTHER && <Field label="Their name" style={{ marginBottom: 0 }}><Input value={f.name} onChange={set("name")} maxLength={80} /></Field>}
        <div className={s.two}>
          <Field label="How" style={{ marginBottom: 0 }}><Select value={f.via} onChange={set("via")}><option value="">Choose</option>{RECORD_VIAS.map((v) => <option key={v} value={v}>{VIA_LABEL[v]}</option>)}</Select></Field>
          <Field label="When" style={{ marginBottom: 0 }}><Input type="date" value={f.on} max={people?.today} onChange={set("on")} /></Field>
        </div>
        {no && <Field label="What has to change" style={{ marginBottom: 0 }}><Textarea value={f.comment} onChange={set("comment")} rows={3} maxLength={1000} /></Field>}
        <Field label="Proof (optional)" info="A screenshot or a PDF of the answer, up to 4 MB." style={{ marginBottom: 0 }}><Input type="file" accept=".pdf,.png,.jpg,.jpeg" onChange={(e) => setProof(e.target.files?.[0] ?? null)} /></Field>
      </div>
    </SidePanel>
  );
}
