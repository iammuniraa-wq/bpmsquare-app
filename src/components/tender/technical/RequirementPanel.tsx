"use client";

import { useRef, useState } from "react";
import Button from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import InfoTip from "@/components/ui/InfoTip";
import SidePanel from "@/components/ui/SidePanel";
import { Input, Select, Textarea } from "@/components/ui/Input";
import { useFeel } from "@/components/FeelProvider";
import { REQUIREMENT_STATUSES, REQUIREMENT_STATUS_LABEL, type Requirement, type RequirementInput, type RequirementStatus } from "@/lib/tender/technical/types";
import { BID_TIPS } from "@/lib/tender/technical/tips";
import { bidFetch } from "./api";
import type { BidStore } from "./useBidWorkspace";
import type { ReadyWorkspace } from "./Gate";
import { DepartmentField } from "./ActionsSection";
import { UPLOAD_CONCURRENCY, runPool, uploadBidFile } from "./uploads";
import { fileHref, sizeText, sourceLabel } from "./view";
import { Chip, ErrorLine, Icon } from "./kit";
import s from "./technical.module.css";

// One requirement in a side panel (a bottom sheet on a phone): who, by when, its state, the answer and the answer files. "Mark ready" is a
// person's action and nothing else sets it.

type Form = { title: string; owner: string; due: string; status: RequirementStatus; points: string; mandatory: boolean; department: string; note: string };

const formOf = (r?: Requirement): Form => ({
  title: r?.title ?? "", owner: r?.owner_user_id ?? "", due: r?.due_date ?? "", status: r?.status ?? "todo", points: r ? String(r.points) : "",
  mandatory: r?.mandatory ?? false, department: r?.department ?? "", note: r?.answer_note ?? "",
});

const inputOf = (f: Form): RequirementInput => ({
  title: f.title.trim(), owner_user_id: f.owner || null, due_date: f.due || null, status: f.status, points: f.points === "" ? 0 : Number(f.points),
  mandatory: f.mandatory, department: f.department || null, answer_note: f.note.trim() || null,
});

/** Only what the person changed, so a colleague's edit of another field is not overwritten. */
export function changedFields(before: Requirement, after: RequirementInput): Partial<RequirementInput> {
  const was = inputOf(formOf(before));
  return Object.fromEntries(Object.entries(after).filter(([k, v]) => was[k as keyof RequirementInput] !== v)) as Partial<RequirementInput>;
}

export default function RequirementPanel({ opportunityId, store, workspace: w, requirement, onClose }: {
  opportunityId: string;
  store: BidStore;
  workspace: ReadyWorkspace;
  /** Absent = a new requirement. */
  requirement?: Requirement;
  onClose: () => void;
}) {
  const { confirm } = useFeel();
  const file = useRef<HTMLInputElement>(null);
  const [form, setForm] = useState<Form>(() => formOf(requirement));
  const [busy, setBusy] = useState<"" | "save" | "ready" | "delete" | "upload">("");
  const [error, setError] = useState("");
  const edit = w.can_edit;
  const answers = requirement ? w.files.filter((f) => f.kind === "answer" && f.requirement_id === requirement.id) : [];

  async function save(extra: Partial<Form> = {}, why: "save" | "ready" = "save") {
    const next = { ...form, ...extra };
    if (!next.title.trim()) { setError("Write what the client asks for"); return; }
    if (next.points !== "" && !(Number(next.points) >= 0)) { setError("Points are a number from 0"); return; }
    setBusy(why);
    setError("");
    let problem = "";
    if (!requirement) {
      const res = await bidFetch(opportunityId, "/requirements", "POST", inputOf(next));
      if (!res.ok) problem = res.error;
    } else {
      const patch = changedFields(requirement, inputOf(next));
      if (Object.keys(patch).length) {
        const res = await bidFetch(opportunityId, `/requirements/${requirement.id}`, "PATCH", patch);
        if (!res.ok) problem = res.error;
      }
    }
    setBusy("");
    if (problem) { setError(problem); return; }
    await store.reload();
    onClose();
  }

  async function remove() {
    if (!requirement || !(await confirm({ title: `Delete ${requirement.title}?`, body: "The requirement leaves the technical bid.", confirmLabel: "Delete", tone: "danger" }))) return;
    setBusy("delete");
    const res = await bidFetch(opportunityId, `/requirements/${requirement.id}`, "DELETE");
    setBusy("");
    if (!res.ok) { setError(res.error); return; }
    await store.reload();
    onClose();
  }

  async function attach(list: File[]) {
    if (!requirement || !list.length) return;
    setBusy("upload");
    setError("");
    const failed: string[] = [];
    await runPool(list, UPLOAD_CONCURRENCY, async (f) => {
      const res = await uploadBidFile(opportunityId, f, { kind: "answer", requirement_id: requirement.id });
      if (!res.ok) failed.push(`${f.name}: ${res.error}`);
    });
    await store.reload();
    setBusy("");
    setError(failed.join(" · "));
  }

  async function removeFile(id: string, name: string) {
    if (!(await confirm({ title: `Remove ${name}?`, body: "The file is removed from the technical bid.", confirmLabel: "Remove", tone: "danger" }))) return;
    const res = await bidFetch(opportunityId, `/files/${id}`, "DELETE");
    if (!res.ok) { setError(res.error); return; }
    await store.reload();
  }

  const asked = requirement ? [sourceLabel(requirement, w.files), requirement.source_ref].filter(Boolean).join(", ") : "";
  const wide: React.CSSProperties = { flex: "1 1 130px", minHeight: 44 };

  return (
    <SidePanel
      title={requirement?.title ?? "Add requirement"} label="Requirement" onClose={onClose}
      subtitle={requirement ? <span className={s.actions} style={{ marginTop: 4 }}><Chip label={`${requirement.points} points`} />{requirement.mandatory && <Chip tone="info" label="Mandatory" />}</span> : undefined}
      footer={edit ? (
        <div className={s.actions} style={{ width: "100%" }}>
          {requirement && <Button variant="quiet" loading={busy === "delete"} data-guide="tender.bid.requirement_delete" style={{ minHeight: 44 }} onClick={() => void remove()}>Delete</Button>}
          <Button variant={requirement && form.status !== "ready" ? "secondary" : "primary"} loading={busy === "save"} disabled={busy !== "" && busy !== "save"} data-guide="tender.bid.requirement_save" style={wide} onClick={() => void save()}>Save</Button>
          {requirement && form.status !== "ready" && <Button variant="primary" loading={busy === "ready"} disabled={busy !== "" && busy !== "ready"} data-guide="tender.bid.mark_ready" style={wide} onClick={() => void save({ status: "ready" }, "ready")}>Mark ready</Button>}
        </div>
      ) : undefined}
    >
      <div className={s.form} data-guide="tender.bid.requirement">
        <div className={s.wide}><ErrorLine message={error} /></div>
        {requirement?.source_file_id ? (
          <div className={s.wide}><a className={s.link} href={fileHref(opportunityId, requirement.source_file_id, requirement.source_page)} target="_blank" rel="noopener noreferrer" data-guide="tender.bid.source"><Icon name="doc" size={14} />Asked in {asked}</a></div>
        ) : requirement?.source_ref ? <div className={`${s.wide} ${s.sub}`} style={{ marginBottom: 12 }}>Asked in {requirement.source_ref}</div> : null}
        <Field label="Requirement" required style={{ gridColumn: "1 / -1" }}><Input value={form.title} disabled={!edit} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Field>
        <Field label="Owner" guide="tender.bid.requirement_owner">
          <Select value={form.owner} disabled={!edit} onChange={(e) => setForm({ ...form, owner: e.target.value })}>
            <option value="">No owner</option>{w.people.map((p) => <option key={p.user_id} value={p.user_id}>{p.name}</option>)}
          </Select>
        </Field>
        <Field label="Due" guide="tender.bid.requirement_due"><Input type="date" value={form.due} disabled={!edit} onChange={(e) => setForm({ ...form, due: e.target.value })} /></Field>
        <Field label="Status" guide="tender.bid.requirement_status">
          <Select value={form.status} disabled={!edit} onChange={(e) => setForm({ ...form, status: e.target.value as RequirementStatus })}>
            {REQUIREMENT_STATUSES.map((k) => <option key={k} value={k}>{REQUIREMENT_STATUS_LABEL[k]}</option>)}
          </Select>
        </Field>
        <Field label="Points"><Input type="number" min="0" inputMode="decimal" value={form.points} disabled={!edit} onChange={(e) => setForm({ ...form, points: e.target.value })} /></Field>
        <DepartmentField value={form.department} departments={w.departments} disabled={!edit} onChange={(department) => setForm({ ...form, department })} />
        <label className={s.tick}><input type="checkbox" checked={form.mandatory} disabled={!edit} onChange={(e) => setForm({ ...form, mandatory: e.target.checked })} />Mandatory</label>
        <Field label="Answer note" style={{ gridColumn: "1 / -1" }}><Textarea value={form.note} disabled={!edit} onChange={(e) => setForm({ ...form, note: e.target.value })} /></Field>
      </div>
      {requirement && (
        <div data-guide="tender.bid.answer_files">
          <div className={s.label}>Answer files<InfoTip label="Answer files">{BID_TIPS.answerFiles}</InfoTip></div>
          <div className={s.rows}>
            {answers.length === 0 && <div className={s.sub} style={{ padding: "8px 0" }}>No file attached.</div>}
            {answers.map((f) => (
              <div key={f.id} className={s.row}>
                <div className={s.grow}><div className={s.title}>{f.name}</div><div className={s.sub}>{sizeText(f.size_bytes)}{f.state === "uploading" ? " · uploading" : ""}</div></div>
                <a className={s.link} href={fileHref(opportunityId, f.id)} target="_blank" rel="noopener noreferrer" aria-label={`Open ${f.name}`}>Open</a>
                {edit && <Button variant="quiet" size="sm" data-guide="tender.bid.answer_remove" aria-label={`Remove ${f.name}`} onClick={() => void removeFile(f.id, f.name)}>Remove</Button>}
              </div>
            ))}
          </div>
          {edit && (
            <>
              <Button variant="secondary" loading={busy === "upload"} data-guide="tender.bid.answer_upload" onClick={() => file.current?.click()}>Attach file</Button>
              <input ref={file} className={s.hidden} type="file" multiple tabIndex={-1} aria-label="Choose answer files" onChange={(e) => { const list = Array.from(e.target.files ?? []); e.target.value = ""; void attach(list); }} />
            </>
          )}
        </div>
      )}
    </SidePanel>
  );
}
