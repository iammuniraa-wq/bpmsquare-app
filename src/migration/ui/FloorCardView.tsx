"use client";

import { useState } from "react";
import type { FloorView } from "../modules/buildingView";
import { InfoTip } from "../host/ui";
import { ITEM_PILL, floorSummary, itemCounts, sourceChip } from "./buildingLogic";
import { useRemembered } from "./useBuilding";
import { TIPS } from "./tips";
import HoldButton from "./HoldButton";
import InputControl from "./InputControl";
import { num, pill, when } from "./words";
import s from "./building.module.css";

const SHOW = 6;

/** A group that opens and closes and remembers which, per floor and project. */
function Group({ k, title, count, tip, initial, force, children }: { k: string; title: string; count: number; tip?: string; initial: boolean; /** Open now, whatever was remembered: the person came here to see this list. */ force?: boolean; children: React.ReactNode }) {
  const [remembered, setOpen] = useRemembered(k, initial);
  const [forced, setForced] = useState(!!force);
  const open = remembered || forced;
  if (count === 0) return null;
  return (
    <section className={s.group}>
      <div className={s.groupHead}>
        <button type="button" className={s.groupBtn} aria-expanded={open} onClick={() => { setOpen(!open); setForced(false); }}>
          <span className={`${s.caret} ${open ? s.caretOpen : ""}`} aria-hidden="true" />{title}<span className={s.groupCount}>{num(count)}</span>
        </button>
        {tip ? <InfoTip label={title}>{tip}</InfoTip> : null}
      </div>
      {open ? <div className={s.groupBody}>{children}</div> : null}
    </section>
  );
}

const MIN_REASON_SHOWN = 8;

/** One by-hand item: what the cockpit found beside the tick. A failed check is accepted with a reason, never ticked away. */
function HandRow({ projectId, line: h, checked, busy, onTick, onChanged }: { projectId: string; line: FloorView["hand"][number]; checked: boolean; busy: boolean; onTick: (line: FloorView["hand"][number], done: boolean, reason?: string) => void; onChanged?: () => void }) {
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  const a = h.assist;
  const why = a?.why && a.why in TIPS ? TIPS[a.why as keyof typeof TIPS] : null;
  const failed = a?.ok === false && !h.done;
  return (
    <div className={s.handRow}>
      <span className={s.itemName}>
        <span className={s.handName}>{h.label}{why ? <InfoTip label={h.label}>{why}</InfoTip> : null}</span>
        <small>{h.path}{h.link ? <> · <a href={h.link} target="_blank" rel="noopener noreferrer">Open</a></> : null}</small>
        {a && a.source !== null ? <small>Old {num(a.source)}{a.target !== null ? ` · New ${num(a.target)}` : ""}</small> : null}
        {a?.message ? <small className={failed ? s.refusal : undefined}>{a.message}</small> : null}
        {a && a.missing.length ? <small>{a.missing.slice(0, 5).join(", ")}{a.missing.length > 5 ? " …" : ""}</small> : null}
        {a?.later && !h.done ? <small>Later</small> : null}
        {h.reason ? <small>Accepted: {h.reason}</small> : h.by ? <small>Ticked by {h.by}{h.at ? `, ${when(h.at)}` : ""}</small> : null}
        {h.file ? <small>{h.file.name} · {num(h.file.rows)} rows{h.file.host ? ` · ${h.file.host}` : ""}</small> : null}
        {h.file?.sample.map((line, i) => <small key={i}>{line}</small>)}
        <InputControl projectId={projectId} place={`${h.module}:${h.step}:${h.item}`} use={h.file ? (h.file.host ? "link" : "file") : null} system={false} hasFile={!!h.file} onDone={() => onChanged?.()} />
        {asking && failed ? (
          <span className={s.reasonRow}>
            <input className={s.reason} value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} aria-label={`${h.label}: why it is accepted`} placeholder="Why is it accepted?" />
            <button type="button" className={s.tick} disabled={busy || reason.trim().length < MIN_REASON_SHOWN} onClick={() => onTick(h, true, reason.trim())}>Accept</button>
          </span>
        ) : null}
      </span>
      {checked
        ? pill(h.done ? "There" : "Not there yet", h.done ? "ok" : "warn")
        : a && h.done && h.by === null
          ? pill("Checked", "ok")
          : failed
            ? <button type="button" className={s.tick} aria-expanded={asking} disabled={busy} onClick={() => setAsking(!asking)}>Accept</button>
            : <button type="button" className={`${s.tick} ${h.done ? s.ticked : ""}`} role="checkbox" aria-checked={h.done} aria-label={`${h.label}: done in D365`} disabled={busy} onClick={() => onTick(h, !h.done)}>{h.done ? "Done" : "Tick"}</button>}
    </div>
  );
}

/** What the floor holds, in the card's place: the questions that are for you, the items with one word each, what is by hand, what is not used. */
export default function FloorCardView({ projectId, view, sourceCode, busy, openHand, load, onBack, onCard, onItem, onTick, onChanged }: {
  projectId: string;
  view: FloorView;
  sourceCode: string | null;
  busy: boolean;
  openHand?: boolean;
  /** Loading this floor alone: the system it goes into, whether it may start now, and what holding does. */
  load?: { system: "test" | "live"; may: boolean; onHold: () => void };
  onBack: () => void;
  onCard: (id: string) => void;
  onItem: (module: FloorView["items"][number]["module"], step: string) => void;
  onTick: (line: FloorView["hand"][number], done: boolean, reason?: string) => void;
  onChanged?: () => void;
}) {
  const f = view.floor;
  const [all, setAll] = useState(false);
  const key = (g: string) => `mig:building:${projectId}:${f.id}:${g}`;
  const open = view.cards.filter((c) => c.answered === null);
  const answered = view.cards.filter((c) => c.answered !== null);
  const items = all ? view.items : view.items.slice(0, SHOW);
  const handGroup = (
    <Group k={key("hand")} title="By hand" count={view.hand.length} tip={TIPS.floorHand} initial={false} force={openHand}>
      {view.hand.map((h) => <HandRow key={h.id} projectId={projectId} onChanged={onChanged} line={h} checked={view.items.find((i) => i.id === h.item)?.state === "checked"} busy={busy} onTick={onTick} />)}
    </Group>
  );
  return (
    <section className={`${s.card} ${s.in}`} aria-live="polite" data-floor-view={f.id}>
      <h2 className={s.title}>{f.label}</h2>
      <p className={s.why}>{floorSummary(f)}</p>
      {openHand ? handGroup : null}
      {open.length || answered.length ? (
        <div className={s.forYou}>
          <p className={s.sub}>For you</p>
          {open.map((c) => <button key={c.id} type="button" className={s.opt} onClick={() => onCard(c.id)}><span className={s.optMain}><b>{c.title}</b></span><span className={s.go} aria-hidden="true">›</span></button>)}
          {answered.map((c) => (
            <div key={c.id} className={s.done}>
              <span className={s.doneText}><span>{c.title}</span><b>{c.answered}</b></span>
              {c.may_change ? <button type="button" className={s.lnk} onClick={() => onCard(c.id)}>Change</button> : null}
            </div>
          ))}
        </div>
      ) : null}
      {view.items.length ? (
        <div className={s.items}>
          <p className={s.sub}>Items<InfoTip label="Items">{TIPS.floorItems}</InfoTip></p>
          {items.map((i) => {
            const chipOf = ITEM_PILL[i.state];
            const chip = sourceChip(i.source ?? undefined, sourceCode);
            const counts = itemCounts(i);
            return (
              <button key={i.id} type="button" className={s.itemRow} onClick={() => onItem(i.module, i.step)}>
                <span className={s.itemName}>{i.label}{counts ? <small>{counts}</small> : null}{i.left_out ? <small>{num(i.left_out)} left out, you chose this</small> : null}{i.kept_balance ? <small>{num(i.kept_balance)} finished, kept: still has a balance</small> : null}{(i.state === "unread" || i.state === "wait") && i.note ? <small className={s.refusal}>{i.note}</small> : null}</span>
                {chip ? <span className={s.chip}>{chip}</span> : null}
                {pill(chipOf.label, chipOf.tone)}
              </button>
            );
          })}
          {view.items.length > SHOW ? <button type="button" className={s.lnk} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${num(view.items.length)}`}</button> : null}
        </div>
      ) : null}
      {openHand ? null : handGroup}
      <Group k={key("off")} title="Not used" count={view.not_used.length} tip={TIPS.floorNotUsed} initial={false}>
        {view.not_used.map((n) => <div key={n.id} className={s.handRow}><span className={s.itemName}>{n.label}<small>{n.why}</small></span></div>)}
      </Group>
      {load && view.company && f.available && view.items.length > 0 && f.state !== "loaded" ? (
        <div className={s.items} data-floor-load={f.id}>
          <p className={s.sub}>Load this floor<InfoTip label="Load this floor">{TIPS.floorLoad}</InfoTip></p>
          <HoldButton company={view.company} floor={f.label} system={load.system} disabled={!load.may} reason={null} busy={busy} onComplete={load.onHold} />
        </div>
      ) : null}
      <div className={s.foot}><button type="button" className={s.lnk} onClick={onBack}>Back</button></div>
    </section>
  );
}
