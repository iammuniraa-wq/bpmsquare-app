"use client";

import { useState } from "react";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import EmptyState from "@/components/ui/EmptyState";
import InfoTip from "@/components/ui/InfoTip";
import { CARD_SURFACE } from "@/components/ui/Card";
import { Select } from "@/components/ui/Input";
import { suggestOwner } from "@/lib/tender/technical/rules";
import { ACTION_KIND_LABEL, type ActionKind, type BidAction, type BidPerson } from "@/lib/tender/technical/types";
import { BID_TIPS } from "@/lib/tender/technical/tips";
import { bidFetch } from "./api";
import type { BidStore } from "./useBidWorkspace";
import type { ReadyWorkspace } from "./Gate";
import { fileHref, sourceLabel, type Tone } from "./view";
import { Chip, ErrorLine, Icon } from "./kit";
import s from "./technical.module.css";

// What was found in the documents, waiting for a person: choose an owner (proposed from the department), assign or dismiss. The quoted
// words sit beside the list, marked when they could not be found in the text that was read.

const SHOWN = 20;
export const KIND_TONE: Record<ActionKind, Tone> = { fact: "info", requirement: "info", task: "plain", contract: "warn", risk: "bad", question: "info", procurement: "plain" };

export type AssignPlan = {
  /** Sent to /actions/assign, with the chosen owners. */
  ids: string[];
  owners: Record<string, string>;
  /** Key facts without an owner are simply kept. */
  keep: string[];
  /** Everything else needs an owner before it can be assigned. */
  missing: number;
};

export const ownerFor = (a: BidAction, chosen: Record<string, string>, people: BidPerson[]): string => chosen[a.id] ?? a.owner_user_id ?? suggestOwner(a.department, people) ?? "";

export function assignPlan(actions: BidAction[], chosen: Record<string, string>, people: BidPerson[]): AssignPlan {
  const plan: AssignPlan = { ids: [], owners: {}, keep: [], missing: 0 };
  for (const a of actions) {
    const owner = ownerFor(a, chosen, people);
    if (owner) { plan.ids.push(a.id); plan.owners[a.id] = owner; }
    else if (a.kind === "fact") plan.keep.push(a.id);
    else plan.missing += 1;
  }
  return plan;
}

export default function SuggestionsSection({ opportunityId, store, workspace: w, onNotice, initialSelected = [] }: {
  opportunityId: string;
  store: BidStore;
  workspace: ReadyWorkspace;
  onNotice: (message: string) => void;
  /** Lets a server render show ticked rows. The page never passes it. */
  initialSelected?: string[];
}) {
  const list = w.actions.filter((a) => a.status === "suggested");
  const [selected, setSelected] = useState<string[]>(initialSelected);
  const [owners, setOwners] = useState<Record<string, string>>({});
  const [current, setCurrent] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const shown = showAll ? list : list.slice(0, SHOWN);
  const picked = list.filter((a) => selected.includes(a.id));
  const plan = assignPlan(picked, owners, w.people);
  const focus = list.find((a) => a.id === current) ?? shown[0] ?? null;

  async function finish(problem: string, notice: string) {
    setBusy(false);
    if (problem) setError(problem);
    else { setSelected([]); onNotice(notice); }
    await store.reload();
  }

  async function assign() {
    setBusy(true);
    setError("");
    let problem = "";
    let told = 0;
    for (const id of plan.keep) {
      const res = await bidFetch(opportunityId, `/actions/${id}`, "PATCH", { status: "open" });
      if (!res.ok) { problem = res.error; break; }
    }
    if (!problem && plan.ids.length) {
      const res = await bidFetch<{ notified: number }>(opportunityId, "/actions/assign", "POST", { ids: plan.ids, owners: plan.owners });
      if (res.ok) told = res.data.notified ?? 0;
      else problem = res.error;
    }
    await finish(problem, `${picked.length} assigned${told ? `, ${told} ${told === 1 ? "person" : "people"} told` : ""}`);
  }

  async function dismiss(ids: string[]) {
    setBusy(true);
    setError("");
    let problem = "";
    for (const id of ids) {
      const res = await bidFetch(opportunityId, `/actions/${id}`, "PATCH", { status: "dismissed" });
      if (!res.ok) { problem = res.error; break; }
    }
    await finish(problem, `${ids.length} dismissed`);
  }

  if (!list.length) return <EmptyState title="No suggestions waiting" text="Read documents with AI, or add actions by hand under All actions." />;

  const source = (a: BidAction) =>
    a.source_file_id ? (
      <a className={s.link} href={fileHref(opportunityId, a.source_file_id, a.source_page)} target="_blank" rel="noopener noreferrer" data-guide="tender.bid.source">{sourceLabel(a, w.files)}</a>
    ) : null;
  const unchecked = (a: BidAction) => a.created_via === "ai" && !a.source_checked;
  const quote = (a: BidAction) => (
    <>
      {a.source_quote ? <blockquote className={s.quote}>{a.source_quote}</blockquote> : <div className={s.sub}>No quoted words.</div>}
      {unchecked(a) && (
        <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}><Chip tone="warn" label="Check the page" /><InfoTip label="Check the page">{BID_TIPS.sourceCheck}</InfoTip></span>
      )}
    </>
  );

  return (
    <div className={s.withSide}>
      <div className="bpm-card" style={{ ...CARD_SURFACE, minWidth: 0 }} data-guide="tender.bid.suggestions">
        <div className={s.bar} style={{ padding: "12px 14px", borderBottom: "1px solid var(--line)" }}>
          <span style={{ display: "inline-flex", alignItems: "center" }}><h2 className="bpm-t-section">Suggestions</h2><InfoTip label="Suggestions">{BID_TIPS.suggestions}</InfoTip></span>
          {w.can_edit && (
            <div className={s.actions}>
              <Button variant="secondary" size="sm" disabled={busy} data-guide="tender.bid.select_all" onClick={() => setSelected(picked.length === list.length ? [] : list.map((a) => a.id))}>{picked.length === list.length ? "Clear" : "Select all"}</Button>
              <Button variant="secondary" size="sm" disabled={busy || !picked.length} data-guide="tender.bid.dismiss" onClick={() => void dismiss(picked.map((a) => a.id))}>Dismiss</Button>
              <Button variant="primary" size="sm" loading={busy} disabled={!picked.length || plan.missing > 0} data-guide="tender.bid.assign" onClick={() => void assign()}>{picked.length ? `Assign ${picked.length}` : "Assign"}</Button>
            </div>
          )}
        </div>
        {plan.missing > 0 && <div role="alert" className={`${s.banner} ${s.warn}`} style={{ borderRadius: 0 }}>Pick an owner for {plan.missing} selected {plan.missing === 1 ? "item" : "items"}.</div>}
        <ErrorLine message={error} />
        {shown.map((a) => (
          <div key={a.id} className={s.pick} data-current={focus?.id === a.id} data-guide="tender.bid.suggestion">
            {w.can_edit && (
              <label className={s.check}>
                <input type="checkbox" aria-label={`Select: ${a.title}`} checked={selected.includes(a.id)} onChange={(e) => { setCurrent(a.id); setSelected((v) => (e.target.checked ? [...v, a.id] : v.filter((x) => x !== a.id))); }} />
              </label>
            )}
            <div className={s.pickBody}>
              <button type="button" className={s.open} aria-pressed={focus?.id === a.id} onClick={() => setCurrent(a.id)}>{a.title}</button>
              {a.detail && <div className={s.sub}>{a.detail}</div>}
              <div className={s.actions}>
                <Chip tone={KIND_TONE[a.kind]} label={ACTION_KIND_LABEL[a.kind]} />
                {a.mandatory && <Chip tone="info" label="Mandatory" />}
                {a.points != null && <Chip label={`${a.points} points`} />}
                {unchecked(a) && <Chip tone="warn" label="Check the page" />}
                {source(a)}
              </div>
            </div>
            {w.can_edit && (
              <div className={`${s.owner} ${s.actions}`}>
                <Select aria-label={`Owner: ${a.title}`} data-guide="tender.bid.owner" value={ownerFor(a, owners, w.people)} onChange={(e) => setOwners((o) => ({ ...o, [a.id]: e.target.value }))} style={{ flex: "1 1 130px", width: "auto" }}>
                  <option value="">{a.department ? `Owner (${a.department})` : "Owner"}</option>
                  {w.people.map((p) => <option key={p.user_id} value={p.user_id}>{p.name}</option>)}
                </Select>
                <Button variant="quiet" size="sm" disabled={busy} aria-label={`Dismiss: ${a.title}`} onClick={() => void dismiss([a.id])}>Dismiss</Button>
              </div>
            )}
            {focus?.id === a.id && <div className={s.inlineQuote}>{quote(a)}</div>}
          </div>
        ))}
        {list.length > SHOWN && <div style={{ padding: 8 }}><Button variant="quiet" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>{showAll ? "Show fewer" : `Show all ${list.length}`}</Button></div>}
      </div>

      {focus && (
        <div className={s.sidePreview}>
          <Card title="Source" action={focus.source_file_id ? <a className={s.link} href={fileHref(opportunityId, focus.source_file_id, focus.source_page)} target="_blank" rel="noopener noreferrer" data-guide="tender.bid.source_open">Open page</a> : undefined}>
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div className={s.sub}>{sourceLabel(focus, w.files) || "Added by hand"}</div>
              {quote(focus)}
              {focus.created_via === "ai" && <div className={s.actions} style={{ flexWrap: "nowrap", alignItems: "flex-start", fontSize: 12, color: "var(--muted)" }}><span style={{ color: "var(--purple)" }}><Icon name="spark" size={14} /></span>Suggested by AI. Check it before assigning.</div>}
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
