"use client";

import { useRef, useState } from "react";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import EmptyState from "@/components/ui/EmptyState";
import Field from "@/components/ui/Field";
import SidePanel from "@/components/ui/SidePanel";
import { Input, Select, Textarea } from "@/components/ui/Input";
import { ACTION_KINDS, ACTION_KIND_LABEL, ACTION_STATUS_LABEL, FILE_STATE_LABEL, type ActionInput, type ActionKind, type ActionStatus, type BidAction } from "@/lib/tender/technical/types";
import { BID_TIPS } from "@/lib/tender/technical/tips";
import { bidFetch } from "./api";
import type { BidStore } from "./useBidWorkspace";
import type { ReadyWorkspace } from "./Gate";
import { UPLOAD_CONCURRENCY, runPool, uploadBidFile } from "./uploads";
import { fileHref, personName, shortDate, sizeText, sourceLabel } from "./view";
import { Chip, ErrorLine, Segmented, Who } from "./kit";
import { KIND_TONE } from "./SuggestionsSection";
import s from "./technical.module.css";

// Key facts, all actions and addenda: the three other lists of the Bid breakdown.

const SHOWN = 20;

type Common = { opportunityId: string; store: BidStore; workspace: ReadyWorkspace; today: string };

function useStatus(opportunityId: string, store: BidStore) {
  const [error, setError] = useState("");
  async function setStatus(id: string, status: ActionStatus) {
    setError("");
    const res = await bidFetch(opportunityId, `/actions/${id}`, "PATCH", { status });
    if (!res.ok) { setError(res.error); return; }
    await store.reload();
  }
  return { error, setStatus };
}

function Source({ opportunityId, action, workspace }: { opportunityId: string; action: BidAction; workspace: ReadyWorkspace }) {
  if (!action.source_file_id) return null;
  return <a className={s.link} href={fileHref(opportunityId, action.source_file_id, action.source_page)} target="_blank" rel="noopener noreferrer" data-guide="tender.bid.source">{sourceLabel(action, workspace.files)}</a>;
}

export function KeyFacts({ opportunityId, store, workspace: w, today }: Common) {
  const facts = w.actions.filter((a) => a.kind === "fact" && a.status !== "dismissed").sort((a, b) => (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999"));
  const { error, setStatus } = useStatus(opportunityId, store);
  const [panel, setPanel] = useState<{ action?: BidAction } | null>(null);
  return (
    <Card title="Key facts" info={BID_TIPS.keyFacts} action={w.can_edit ? <Button variant="secondary" size="sm" data-guide="tender.bid.add_fact" onClick={() => setPanel({})}>Add fact</Button> : undefined}>
      <ErrorLine message={error} />
      <div className={s.rows} data-guide="tender.bid.facts">
        {facts.length === 0 && <div className={s.sub}>No key facts yet.</div>}
        {facts.map((a) => (
          <div key={a.id} className={s.row}>
            <div className={s.grow}>
              <div className={s.title}>{a.title}</div>
              {a.detail && <div className={s.sub}>{a.detail}</div>}
              <Source opportunityId={opportunityId} action={a} workspace={w} />
            </div>
            {a.due_date && <Chip tone="info" label={shortDate(a.due_date, today)} />}
            {a.status === "suggested" && <Chip tone="ai" label="Suggested" />}
            {a.created_via === "ai" && !a.source_checked && <Chip tone="warn" label="Check the page" />}
            {w.can_edit && (
              <div className={s.actions}>
                {a.status === "suggested" && <Button variant="secondary" size="sm" data-guide="tender.bid.keep_fact" aria-label={`Keep: ${a.title}`} onClick={() => void setStatus(a.id, "open")}>Keep</Button>}
                {a.status === "suggested" && <Button variant="quiet" size="sm" aria-label={`Dismiss: ${a.title}`} onClick={() => void setStatus(a.id, "dismissed")}>Dismiss</Button>}
                <Button variant="quiet" size="sm" aria-label={`Edit: ${a.title}`} onClick={() => setPanel({ action: a })}>Edit</Button>
              </div>
            )}
          </div>
        ))}
      </div>
      {panel && <ActionPanel opportunityId={opportunityId} workspace={w} action={panel.action} kind="fact" onClose={() => setPanel(null)} onSaved={async () => { setPanel(null); await store.reload(); }} />}
    </Card>
  );
}

type Filter = "open" | "done" | "dismissed" | "all";

export function AllActions({ opportunityId, store, workspace: w, today }: Common) {
  const { error, setStatus } = useStatus(opportunityId, store);
  const [filter, setFilter] = useState<Filter>("open");
  const [showAll, setShowAll] = useState(false);
  const [panel, setPanel] = useState<{ action?: BidAction } | null>(null);
  const decided = w.actions.filter((a) => a.status !== "suggested");
  const list = decided.filter((a) => filter === "all" || a.status === filter).sort((a, b) => (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999"));
  const shown = showAll ? list : list.slice(0, SHOWN);
  return (
    <Card title="All actions" info={BID_TIPS.actions} action={w.can_edit ? <Button variant="primary" size="sm" data-guide="tender.bid.add_action" onClick={() => setPanel({})}>Add action</Button> : undefined}>
      <div className={s.col}>
        <Segmented<Filter> label="Which actions" guide="tender.bid.action_filter" value={filter} onChange={setFilter} items={[{ id: "open", label: "Open" }, { id: "done", label: "Done" }, { id: "dismissed", label: "Dismissed" }, { id: "all", label: "All" }]} />
        <ErrorLine message={error} />
        <div className={s.rows} data-guide="tender.bid.actions">
          {list.length === 0 && <div className={s.sub}>{decided.length === 0 ? "Nothing assigned or added yet." : "Nothing in this list."}</div>}
          {shown.map((a) => {
            const late = a.status === "open" && !!a.due_date && a.due_date < today;
            return (
              <div key={a.id} className={s.row}>
                <div className={s.grow}>
                  <div className={s.title}>{a.title}</div>
                  <div className={s.actions}>
                    <Chip tone={KIND_TONE[a.kind]} label={ACTION_KIND_LABEL[a.kind]} />
                    <Source opportunityId={opportunityId} action={a} workspace={w} />
                  </div>
                </div>
                <Who name={personName(w.people, a.owner_user_id)} />
                {a.due_date && <span style={{ fontSize: 12.5, color: late ? "var(--redink)" : "var(--muted)", fontWeight: late ? 700 : 400 }}>{shortDate(a.due_date, today)}</span>}
                <Chip tone={late ? "bad" : a.status === "done" ? "good" : "plain"} label={late ? "Late" : ACTION_STATUS_LABEL[a.status]} />
                {w.can_edit && (
                  <div className={s.actions}>
                    <Button variant="secondary" size="sm" data-guide="tender.bid.action_done" aria-label={`${a.status === "open" ? "Done" : "Reopen"}: ${a.title}`} onClick={() => void setStatus(a.id, a.status === "open" ? "done" : "open")}>{a.status === "open" ? "Done" : "Reopen"}</Button>
                    <Button variant="quiet" size="sm" aria-label={`Edit: ${a.title}`} onClick={() => setPanel({ action: a })}>Edit</Button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
        {list.length > SHOWN && <Button variant="quiet" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>{showAll ? "Show fewer" : `Show all ${list.length}`}</Button>}
      </div>
      {panel && <ActionPanel opportunityId={opportunityId} workspace={w} action={panel.action} kind="task" onClose={() => setPanel(null)} onSaved={async () => { setPanel(null); await store.reload(); }} />}
    </Card>
  );
}

function ActionPanel({ opportunityId, workspace: w, action, kind, onClose, onSaved }: {
  opportunityId: string; workspace: ReadyWorkspace; action?: BidAction; kind: ActionKind; onClose: () => void; onSaved: () => Promise<void>;
}) {
  const [form, setForm] = useState({
    kind: action?.kind ?? kind, title: action?.title ?? "", detail: action?.detail ?? "", owner: action?.owner_user_id ?? "",
    department: action?.department ?? "", due: action?.due_date ?? "", points: action?.points != null ? String(action.points) : "", mandatory: action?.mandatory ?? false,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const requirement = form.kind === "requirement";
  // A line typed here never becomes a scored requirement (the server only makes one from a suggestion): those are added on Technical bid.
  const kinds = ACTION_KINDS.filter((k) => k !== "requirement" || action?.kind === "requirement");

  async function save() {
    if (!form.title.trim()) { setError("Write a title"); return; }
    setBusy(true);
    setError("");
    const body: ActionInput = {
      kind: form.kind, title: form.title.trim(), detail: form.detail.trim() || null, owner_user_id: form.owner || null, department: form.department.trim() || null,
      due_date: form.due || null, ...(requirement ? { points: form.points === "" ? null : Number(form.points), mandatory: form.mandatory } : {}),
    };
    const res = action ? await bidFetch(opportunityId, `/actions/${action.id}`, "PATCH", body) : await bidFetch(opportunityId, "/actions", "POST", body);
    setBusy(false);
    if (!res.ok) { setError(res.error); return; }
    await onSaved();
  }

  return (
    <SidePanel title={action ? action.title : "Add"} label={action ? "Edit action" : "Add action"} onClose={onClose}
      footer={<Button variant="primary" loading={busy} data-guide="tender.bid.action_save" style={{ minHeight: 44, flex: "1 1 160px" }} onClick={() => void save()}>Save</Button>}>
      <div className={s.form}>
        <div className={s.wide}><ErrorLine message={error} /></div>
        <Field label="Kind"><Select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as ActionKind })}>{kinds.map((k) => <option key={k} value={k}>{ACTION_KIND_LABEL[k]}</option>)}</Select></Field>
        <Field label="Due"><Input type="date" value={form.due} onChange={(e) => setForm({ ...form, due: e.target.value })} /></Field>
        <Field label="Title" required style={{ gridColumn: "1 / -1" }}><Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Field>
        <Field label="Detail" style={{ gridColumn: "1 / -1" }}><Textarea value={form.detail} onChange={(e) => setForm({ ...form, detail: e.target.value })} /></Field>
        <Field label="Owner">
          <Select value={form.owner} onChange={(e) => setForm({ ...form, owner: e.target.value })}>
            <option value="">No owner</option>{w.people.map((p) => <option key={p.user_id} value={p.user_id}>{p.name}</option>)}
          </Select>
        </Field>
        <DepartmentField value={form.department} departments={w.departments} onChange={(department) => setForm({ ...form, department })} />
        {requirement && (
          <>
            <Field label="Points"><Input type="number" min="0" inputMode="decimal" value={form.points} onChange={(e) => setForm({ ...form, points: e.target.value })} /></Field>
            <label className={s.tick}><input type="checkbox" checked={form.mandatory} onChange={(e) => setForm({ ...form, mandatory: e.target.checked })} />Mandatory</label>
          </>
        )}
      </div>
    </SidePanel>
  );
}

export function DepartmentField({ value, departments, disabled, onChange }: { value: string; departments: string[]; disabled?: boolean; onChange: (v: string) => void }) {
  const all = value && !departments.includes(value) ? [...departments, value] : departments;
  return (
    <Field label="Department">
      <Select value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
        <option value="">None</option>{all.map((d) => <option key={d} value={d}>{d}</option>)}
      </Select>
    </Field>
  );
}

export function Addenda({ opportunityId, store, workspace: w, today }: Common) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const files = w.files.filter((f) => f.kind === "client" && f.addendum_no != null);
  const numbers = [...new Set(files.map((f) => f.addendum_no as number))].sort((a, b) => b - a);
  const next = (numbers[0] ?? 0) + 1;

  async function upload(list: File[]) {
    if (!list.length) return;
    setBusy(true);
    setError("");
    const failed: string[] = [];
    await runPool(list, UPLOAD_CONCURRENCY, async (file) => {
      const res = await uploadBidFile(opportunityId, file, { kind: "client", addendum_no: next });
      if (!res.ok) failed.push(`${file.name}: ${res.error}`);
    });
    setBusy(false);
    setError(failed.join(" · "));
    await store.reload();
  }

  return (
    <div className={s.col}>
      {w.can_edit && (
        <div className={s.actions}>
          <Button variant="primary" loading={busy} data-guide="tender.bid.upload_addendum" onClick={() => input.current?.click()}>Upload addendum {next}</Button>
          <input ref={input} className={s.hidden} type="file" multiple tabIndex={-1} aria-label={`Choose the files of addendum ${next}`} onChange={(e) => { const list = Array.from(e.target.files ?? []); e.target.value = ""; void upload(list); }} />
        </div>
      )}
      <ErrorLine message={error} />
      {numbers.length === 0 && <EmptyState title="No addenda" text="When the client sends a change, upload it here." />}
      {numbers.map((n) => (
        <Card key={n} title={`Addendum ${n}`} info={BID_TIPS.addenda}>
          <div className={s.rows} data-guide="tender.bid.addenda">
            {files.filter((f) => f.addendum_no === n).map((f) => (
              <div key={f.id} className={s.row}>
                <div className={s.grow}>
                  <a className={s.link} href={fileHref(opportunityId, f.id)} target="_blank" rel="noopener noreferrer">{f.name}</a>
                  <div className={s.sub}>{sizeText(f.size_bytes)} · received {shortDate(f.created_at, today)}</div>
                  {f.summary && <div style={{ fontSize: 12.5, color: "var(--muted)" }}>{f.summary}</div>}
                </div>
                <Chip tone={f.state === "failed" ? "bad" : f.state === "read" ? "good" : "plain"} label={FILE_STATE_LABEL[f.state]} />
              </div>
            ))}
          </div>
        </Card>
      ))}
    </div>
  );
}
