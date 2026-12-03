"use client";

import { useEffect, useState } from "react";
import Button from "@/components/ui/Button";
import EmptyState from "@/components/ui/EmptyState";
import InfoTip from "@/components/ui/InfoTip";
import { CARD_SURFACE } from "@/components/ui/Card";
import { readiness } from "@/lib/tender/technical/rules";
import type { Requirement } from "@/lib/tender/technical/types";
import { BID_TIPS } from "@/lib/tender/technical/tips";
import type { BidStore } from "./useBidWorkspace";
import type { ReadyWorkspace } from "./Gate";
import RequirementPanel from "./RequirementPanel";
import { filterRequirements, personName, requirementState, shortDate, type RequirementFilter } from "./view";
import { Chip, Meter, Segmented, Who, pct } from "./kit";
import s from "./technical.module.css";

// The client's requirements: the score bar against the pass mark, the filters and the list. A row opens the side panel.

const SHOWN = 30;

export default function RequirementsView({ opportunityId, store, workspace: w, currentUserId, today, cards, focus, initialOpen = null }: {
  opportunityId: string;
  store: BidStore;
  workspace: ReadyWorkspace;
  currentUserId: string;
  today: string;
  cards: boolean;
  focus?: { filter?: RequirementFilter; requirementId?: string; n: number } | null;
  /** Lets a server render show the panel. The page never passes it. */
  initialOpen?: string | "new" | null;
}) {
  const [filter, setFilter] = useState<RequirementFilter>(focus?.filter ?? "all");
  const [open, setOpen] = useState<string | null>(focus?.requirementId ?? initialOpen);
  const [showAll, setShowAll] = useState(false);
  useEffect(() => {
    if (!focus) return;
    setFilter(focus.filter ?? "all");
    if (focus.requirementId) setOpen(focus.requirementId);
    // Only a new press moves the person.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.n]);

  const r = readiness(w.requirements, today);
  const passMark = w.setup.pass_mark;
  const notStarted = Math.max(0, r.points_total - r.points_ready - r.points_doing - r.points_late);
  const scale = Math.max(r.points_total, passMark ?? 0);
  const list = filterRequirements(w.requirements, filter, currentUserId, today);
  const shown = showAll ? list : list.slice(0, SHOWN);
  const selected = w.requirements.find((q) => q.id === open);
  const words = `Ready ${r.points_ready} · In progress ${r.points_doing} · Late ${r.points_late} · Not started ${notStarted}${passMark != null ? ` · Pass mark ${passMark}` : ""}`;

  const state = (q: Requirement) => {
    const st = requirementState(q, today);
    return <Chip tone={st.tone} label={st.label} />;
  };
  const late = (q: Requirement) => requirementState(q, today).tone === "bad";
  const add = w.can_edit ? <Button variant="primary" data-guide="tender.bid.add_requirement" onClick={() => setOpen("new")}>Add requirement</Button> : null;

  return (
    <div className={s.col}>
      <div className={s.bar}>
        <Segmented<RequirementFilter> label="Which requirements" guide="tender.bid.filter" value={filter} onChange={setFilter} items={[{ id: "all", label: "All" }, { id: "mine", label: "Mine" }, { id: "mandatory", label: "Mandatory" }, { id: "late", label: "Late" }]} />
        {!cards && add}
      </div>

      <div className="bpm-card" data-guide="tender.bid.score" style={{ ...CARD_SURFACE, padding: 14 }}>
        <div className={s.bar} style={{ marginBottom: 12 }}>
          <span style={{ display: "inline-flex", alignItems: "center", fontSize: 14, fontWeight: 700 }}>{r.points_ready} of {r.points_total} points ready<InfoTip label="Score points">{BID_TIPS.score}</InfoTip></span>
          <span className={s.sub}>{words}</span>
        </div>
        <Meter label={words} mark={passMark != null ? pct(passMark, scale) : null} segments={[{ pct: pct(r.points_ready, scale), tone: "good" }, { pct: pct(r.points_doing, scale), tone: "warn" }, { pct: pct(r.points_late, scale), tone: "bad" }]} />
      </div>

      {w.requirements.length === 0 ? (
        <EmptyState title="No requirement is listed yet" text={w.can_edit ? "Add what the client asks you to show." : "Nothing has been added to this technical bid."} />
      ) : list.length === 0 ? (
        <EmptyState title="Nothing in this filter" text="Choose All to see every requirement." />
      ) : cards ? (
        <div className={s.cards} data-guide="tender.bid.requirements">
          {shown.map((q) => (
            <button key={q.id} type="button" className={s.card} onClick={() => setOpen(q.id)} data-guide="tender.bid.requirement_open">
              <span className={s.bar} style={{ flexWrap: "nowrap", alignItems: "flex-start" }}><span className={s.title}>{q.title}</span>{state(q)}</span>
              <span className={s.actions} style={{ fontSize: 12, color: "var(--hint)" }}>
                <span>{personName(w.people, q.owner_user_id) || "No owner"}{q.due_date ? ` · ${shortDate(q.due_date, today)}` : ""} · {q.points} pts</span>
                {q.mandatory && <Chip tone="info" label="Mandatory" />}
              </span>
            </button>
          ))}
        </div>
      ) : (
        <div className={s.wrap} data-guide="tender.bid.requirements">
          <table className={s.table}>
            <thead><tr><th>Requirement</th><th className={s.num}>Pts</th><th>Owner</th><th>Due</th><th>Status</th></tr></thead>
            <tbody>
              {shown.map((q) => (
                <tr key={q.id} aria-selected={open === q.id} onClick={() => setOpen(q.id)} style={{ cursor: "pointer" }}>
                  <td>
                    <span className={s.actions}>
                      <button type="button" className={s.open} data-guide="tender.bid.requirement_open" onClick={(e) => { e.stopPropagation(); setOpen(q.id); }}>{q.title}</button>
                      {q.mandatory && <Chip tone="info" label="Mandatory" />}
                    </span>
                  </td>
                  <td className={s.num}>{q.points}</td>
                  <td><Who name={personName(w.people, q.owner_user_id)} /></td>
                  <td style={{ whiteSpace: "nowrap", color: late(q) ? "var(--redink)" : "var(--muted)", fontWeight: late(q) ? 700 : 400 }}>{shortDate(q.due_date, today) || "No date"}</td>
                  <td>{state(q)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {list.length > SHOWN && <Button variant="quiet" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>{showAll ? "Show fewer" : `Show all ${list.length}`}</Button>}
      {/* On a phone the one primary action sticks to the screen, the same bar the tender's Overview saves with. */}
      {cards && add && <div className="bpm-form-footer tender-savebar" style={{ marginTop: 0, justifyContent: "flex-start", paddingRight: 84 }}>{add}</div>}

      {open === "new" && w.can_edit && <RequirementPanel key="new" opportunityId={opportunityId} store={store} workspace={w} onClose={() => setOpen(null)} />}
      {selected && <RequirementPanel key={selected.id} opportunityId={opportunityId} store={store} workspace={w} requirement={selected} onClose={() => setOpen(null)} />}
    </div>
  );
}
