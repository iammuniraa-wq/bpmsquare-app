"use client";

import { useState } from "react";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import Field from "@/components/ui/Field";
import InfoTip from "@/components/ui/InfoTip";
import SidePanel from "@/components/ui/SidePanel";
import { Input, Select, Textarea } from "@/components/ui/Input";
import { useFeel } from "@/components/FeelProvider";
import { REQUIREMENT_STATUS_LABEL, type Level, type RegisterEntry, type RegisterInput, type RegisterKind, type RegisterStatus } from "@/lib/tender/technical/types";
import { BID_TIPS } from "@/lib/tender/technical/tips";
import { bidFetch } from "./api";
import type { BidStore } from "./useBidWorkspace";
import type { ReadyWorkspace } from "./Gate";
import { DepartmentField } from "./ActionsSection";
import { numberText, personName } from "./view";
import { Chip, ErrorLine, Icon, Meter, Tile, pct } from "./kit";
import s from "./technical.module.css";

// Internal review: department reviews, exclusions and deviations from vendors, and the risk register. Internal only; nothing here goes
// into either envelope.

const STATUS_LABEL: Record<RegisterStatus, string> = { todo: REQUIREMENT_STATUS_LABEL.todo, doing: REQUIREMENT_STATUS_LABEL.doing, done: "Done" };
const LEVEL_LABEL: Record<Level, string> = { low: "Low", medium: "Medium", high: "High" };
const KIND_NAME: Record<RegisterKind, string> = { review: "review", deviation: "deviation", risk: "risk" };

const total = (list: RegisterEntry[]) => list.reduce((n, e) => n + (e.amount ?? 0), 0);

export default function ReviewView({ opportunityId, store, workspace: w }: { opportunityId: string; store: BidStore; workspace: ReadyWorkspace }) {
  const [panel, setPanel] = useState<{ kind: RegisterKind; entry?: RegisterEntry } | null>(null);
  const of = (kind: RegisterKind) => w.register.filter((e) => e.kind === kind).sort((a, b) => a.sort_order - b.sort_order);
  const reviews = of("review"), deviations = of("deviation"), risks = of("risk");
  const done = reviews.filter((e) => e.status === "done").length;
  const doing = reviews.filter((e) => e.status === "doing").length;
  const cur = w.currency;

  const add = (kind: RegisterKind) => (w.can_edit ? <Button variant="secondary" size="sm" data-guide={`tender.bid.add_${kind}`} onClick={() => setPanel({ kind })}>Add {KIND_NAME[kind]}</Button> : undefined);
  const edit = (e: RegisterEntry) => (w.can_edit ? <Button variant="quiet" size="sm" data-guide="tender.bid.edit_register" aria-label={`Edit ${e.title}`} onClick={() => setPanel({ kind: e.kind, entry: e })}>Edit</Button> : null);

  const money = (list: RegisterEntry[], sub: (e: RegisterEntry) => string, empty: string) => (
    <div className={s.rows}>
      {list.length === 0 && <div className={s.sub}>{empty}</div>}
      {list.map((e) => (
        <div key={e.id} className={`${s.row} ${s.keep}`}>
          <div className={s.grow}><div className={s.title}>{e.title}</div><div className={s.sub}>{sub(e)}</div></div>
          <span className={s.num} style={{ fontWeight: 700, marginLeft: "auto" }}>{e.amount != null ? numberText(e.amount) : ""}</span>
          {edit(e)}
        </div>
      ))}
    </div>
  );

  return (
    <div className={s.col}>
      <div className={`${s.banner} ${s.warn} ${s.keep}`} data-guide="tender.bid.internal_only">
        <Icon name="lock" size={17} />
        <span className={s.grow}><strong>Internal only.</strong> Nothing on this screen goes into either envelope.</span>
        <InfoTip label="Internal review">{BID_TIPS.internal}</InfoTip>
      </div>
      <div className={s.tiles}>
        <Tile label="Reviews done" value={`${done} of ${reviews.length}`}>
          <Meter label={`${done} of ${reviews.length} reviews done, ${doing} in progress`} segments={[{ pct: pct(done, reviews.length), tone: "good" }, { pct: pct(doing, reviews.length), tone: "warn" }]} />
        </Tile>
        <Tile label="Vendor deviations" value={numberText(total(deviations))} sub={`${cur} allowed`} />
        <Tile label="Risk contingency" value={numberText(total(risks))} sub={`${cur} allowed`} />
        <Tile label="Total allowance" value={numberText(total(deviations) + total(risks))} sub={cur} />
      </div>
      <div className={s.two}>
        <div className={s.col}>
          <Card title="Exclusions and deviations from vendors" action={add("deviation")}>
            {money(deviations, (e) => [e.cover, e.department].filter(Boolean).join(" · ") || "No cover written", "No deviations listed.")}
          </Card>
          <Card title="Risk register" action={add("risk")}>
            {money(risks, (e) => [e.likelihood ? `Likelihood ${LEVEL_LABEL[e.likelihood].toLowerCase()}` : "", e.impact ? `Impact ${LEVEL_LABEL[e.impact].toLowerCase()}` : "", e.cover ?? ""].filter(Boolean).join(" · ") || "Not rated", "No risks listed.")}
          </Card>
        </div>
        <Card title="Reviews" action={add("review")}>
          <div className={s.rows}>
            {reviews.length === 0 && <div className={s.sub}>No reviews listed.</div>}
            {reviews.map((e) => (
              <div key={e.id} className={`${s.row} ${s.keep}`}>
                <div className={s.grow}><div className={s.title}>{e.title}</div><div className={s.sub}>{[e.department, personName(w.people, e.owner_user_id)].filter(Boolean).join(" · ")}</div></div>
                <Chip tone={e.status === "done" ? "good" : e.status === "doing" ? "warn" : "plain"} label={STATUS_LABEL[e.status]} />
                {edit(e)}
              </div>
            ))}
          </div>
        </Card>
      </div>
      {panel && <RegisterPanel opportunityId={opportunityId} store={store} workspace={w} kind={panel.kind} entry={panel.entry} nextOrder={of(panel.kind).length} onClose={() => setPanel(null)} />}
    </div>
  );
}

function RegisterPanel({ opportunityId, store, workspace: w, kind, entry, nextOrder, onClose }: {
  opportunityId: string; store: BidStore; workspace: ReadyWorkspace; kind: RegisterKind; entry?: RegisterEntry; nextOrder: number; onClose: () => void;
}) {
  const { confirm } = useFeel();
  const [form, setForm] = useState({
    title: entry?.title ?? "", department: entry?.department ?? "", status: (entry?.status ?? "todo") as RegisterStatus, cover: entry?.cover ?? "",
    likelihood: (entry?.likelihood ?? "") as Level | "", impact: (entry?.impact ?? "") as Level | "", amount: entry?.amount != null ? String(entry.amount) : "", owner: entry?.owner_user_id ?? "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save() {
    if (!form.title.trim()) { setError("Write a title"); return; }
    if (form.amount !== "" && !Number.isFinite(Number(form.amount))) { setError("The amount is a number"); return; }
    setBusy(true);
    setError("");
    const body: RegisterInput = {
      kind, title: form.title.trim(), department: form.department || null, owner_user_id: form.owner || null,
      ...(kind === "review" ? { status: form.status } : { cover: form.cover.trim() || null, amount: form.amount === "" ? null : Number(form.amount) }),
      ...(kind === "risk" ? { likelihood: form.likelihood || null, impact: form.impact || null } : {}),
      ...(entry ? {} : { sort_order: nextOrder }),
    };
    const res = entry ? await bidFetch(opportunityId, `/register/${entry.id}`, "PATCH", body) : await bidFetch(opportunityId, "/register", "POST", body);
    setBusy(false);
    if (!res.ok) { setError(res.error); return; }
    await store.reload();
    onClose();
  }

  async function remove() {
    if (!entry || !(await confirm({ title: `Delete ${entry.title}?`, body: "It leaves the internal review.", confirmLabel: "Delete", tone: "danger" }))) return;
    const res = await bidFetch(opportunityId, `/register/${entry.id}`, "DELETE");
    if (!res.ok) { setError(res.error); return; }
    await store.reload();
    onClose();
  }

  const levels = (value: Level | "", onChange: (v: Level | "") => void) => (
    <Select value={value} onChange={(e) => onChange(e.target.value as Level | "")}>
      <option value="">Not rated</option>{(Object.keys(LEVEL_LABEL) as Level[]).map((k) => <option key={k} value={k}>{LEVEL_LABEL[k]}</option>)}
    </Select>
  );

  return (
    <SidePanel title={entry?.title ?? `Add ${KIND_NAME[kind]}`} label={`Internal ${KIND_NAME[kind]}`} onClose={onClose}
      footer={
        <>
          {entry && <Button variant="quiet" disabled={busy} data-guide="tender.bid.register_delete" style={{ minHeight: 44 }} onClick={() => void remove()}>Delete</Button>}
          <Button variant="primary" loading={busy} data-guide="tender.bid.register_save" style={{ minHeight: 44, flex: "1 1 160px" }} onClick={() => void save()}>Save</Button>
        </>
      }>
      <div className={s.form}>
        <div className={s.wide}><ErrorLine message={error} /></div>
        <Field label="Title" required style={{ gridColumn: "1 / -1" }}><Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Field>
        {kind === "review" && (
          <Field label="Status"><Select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as RegisterStatus })}>{(Object.keys(STATUS_LABEL) as RegisterStatus[]).map((k) => <option key={k} value={k}>{STATUS_LABEL[k]}</option>)}</Select></Field>
        )}
        {kind === "risk" && (
          <>
            <Field label="Likelihood">{levels(form.likelihood, (likelihood) => setForm({ ...form, likelihood }))}</Field>
            <Field label="Impact">{levels(form.impact, (impact) => setForm({ ...form, impact }))}</Field>
          </>
        )}
        {kind !== "review" && (
          <>
            <Field label={`${kind === "risk" ? "Contingency" : "Allowance"} (${w.currency})`}><Input type="number" inputMode="decimal" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></Field>
            <Field label="How it is covered" style={{ gridColumn: "1 / -1" }}><Textarea value={form.cover} onChange={(e) => setForm({ ...form, cover: e.target.value })} /></Field>
          </>
        )}
        <DepartmentField value={form.department} departments={w.departments} onChange={(department) => setForm({ ...form, department })} />
        <Field label="Owner"><Select value={form.owner} onChange={(e) => setForm({ ...form, owner: e.target.value })}><option value="">No owner</option>{w.people.map((p) => <option key={p.user_id} value={p.user_id}>{p.name}</option>)}</Select></Field>
      </div>
    </SidePanel>
  );
}
