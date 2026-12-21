"use client";

import { useEffect, useRef, useState } from "react";
import type { Card } from "../modules/cardTypes";
import type { BuildingView } from "../modules/buildingView";
import { InfoTip } from "../host/ui";
import { dotsOf, lookShare, sourceChip } from "./buildingLogic";
import { TIPS, type TipId } from "./tips";
import { num } from "./words";
import s from "./building.module.css";

const LOOK_ROWS = 8;
const isField = (el: EventTarget | null): boolean => el instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName);
const dialogOpen = (): boolean => typeof document !== "undefined" && !!document.querySelector("[data-side-panel]");

/** The progress of the questions: segments for a few, one bar for many. A text alternative says the same in words. */
export function Dots({ dots }: { dots: BuildingView["dots"] }) {
  const d = dotsOf(dots);
  if (d.total === 0) return null;
  return (
    <div className={s.dots} role="img" aria-label={d.label}>
      {d.segments
        ? Array.from({ length: d.total }, (_, i) => <i key={i} className={i < d.answered ? s.dotDone : i === d.answered ? s.dotNow : ""} />)
        : <i className={s.dotBar} style={{ width: `${Math.round((d.answered / d.total) * 100)}%` }} />}
    </div>
  );
}

export function Title({ children, info, tip }: { children: React.ReactNode; info?: string; tip?: TipId }) {
  const text = tip ? TIPS[tip] : info;
  return <h2 className={s.title}>{children}{text ? <InfoTip label="this question">{text}</InfoTip> : null}</h2>;
}

export default function QuestionCard({ card, recommended, dots, undo, sourceCode, confirm, busy, focus, onChoose, onLater, onUndo, onOpenItem }: {
  card: Card;
  recommended: boolean;
  dots: BuildingView["dots"];
  undo: BuildingView["undo"];
  /** The code of the company read from, for the chip of an option that takes its value from there. */
  sourceCode: string | null;
  /** What the bar understood: that option is ringed and Enter uses it. */
  confirm: { option: string; value: string | null; text: string } | null;
  busy: boolean;
  /** Move focus to the first option: after the user has answered something, not on the first paint. */
  focus: boolean;
  onChoose: (option: string, value?: string) => void;
  onLater: () => void;
  onUndo: () => void;
  onOpenItem?: (item: string) => void;
}) {
  const edit = card.edit;
  const [value, setValue] = useState(edit?.value ?? "");
  const [look, setLook] = useState(false);
  const [all, setAll] = useState(false);
  const first = useRef<HTMLButtonElement>(null);
  const len = value.length;
  const bad = !!edit && (len === 0 || len > edit.max);

  useEffect(() => {
    if (focus) first.current?.focus({ preventScroll: true });
  }, [focus, card.id]);

  const choose = (id: string) => onChoose(id, edit ? value : undefined);
  const chooseRef = useRef(choose);
  chooseRef.current = choose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (busy || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || isField(e.target) || dialogOpen()) return;
      const n = /^[23]$/.test(e.key) ? Number(e.key) - 1 : e.key === "Enter" && e.target === document.body ? 0 : -1;
      if (n < 0) return;
      const id = n === 0 && confirm ? confirm.option : card.options[n]?.id;
      if (!id) return;
      if (n === 0 && !confirm && bad) return;
      e.preventDefault();
      chooseRef.current(id);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [busy, card.options, confirm, bad]);

  const rows = card.look ?? [];
  const shown = all ? rows : rows.slice(0, LOOK_ROWS);
  return (
    <section className={`${s.card} ${s.in}`} aria-live="polite" aria-busy={busy} data-card={card.id} data-rule={card.rule}>
      <Dots dots={dots} />
      <Title info={card.info && card.info in TIPS ? TIPS[card.info as TipId] : undefined}>{card.title}</Title>
      <p className={s.why}>{card.why}</p>
      {edit ? (
        <div className={s.edit}>
          <textarea
            className={s.editBox} rows={2} value={value} aria-label={edit.label} aria-invalid={bad} aria-describedby={`${card.id}-len`}
            onChange={(e) => setValue(e.target.value.replace(/\r?\n/g, " "))}
            onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }}
          />
          <p id={`${card.id}-len`} className={`${s.len} ${bad ? s.bad : ""}`}>{num(len)} of {num(edit.max)} characters</p>
        </div>
      ) : null}
      <div className={s.opts}>
        {card.options.map((o, i) => {
          const chip = sourceChip(o.source, sourceCode);
          const rec = i === 0 && recommended;
          const ringed = confirm?.option === o.id;
          return (
            <button
              key={o.id} ref={i === 0 ? first : undefined} type="button"
              className={`${s.opt} ${rec ? s.rec : ""} ${ringed ? s.ring : ""}`}
              disabled={busy || (i === 0 && bad)} aria-keyshortcuts={i === 0 ? "Enter" : String(i + 1)}
              data-option={o.id} onClick={() => choose(o.id)}
            >
              <span className={s.optMain}><b>{o.label}</b>{o.sub ? <small>{o.sub}</small> : null}</span>
              {chip ? <span className={s.chip}>{chip}</span> : null}
              <kbd className={s.kbd} aria-hidden="true">{i === 0 ? "Enter" : i + 1}</kbd>
            </button>
          );
        })}
      </div>
      {confirm ? <p className={s.understood} role="status">{confirm.text} Press Enter to use it.</p> : null}
      <div className={s.foot}>
        {rows.length ? <button type="button" className={s.lnk} aria-expanded={look} onClick={() => setLook(!look)}>Look inside</button> : null}
        {card.later ? <button type="button" className={s.lnk} disabled={busy} onClick={onLater}>Ask me later</button> : null}
        {undo ? <button type="button" className={s.lnk} disabled={busy} onClick={onUndo}>Undo: {undo.label}</button> : null}
      </div>
      {look && rows.length ? (
        <div className={s.look}>
          {shown.map((r, i) => {
            const share = lookShare(r.value);
            const inner = (
              <>
                <span className={s.lookName}>{r.label}{r.note ? <small>{r.note}</small> : null}</span>
                <span className={s.lookBar} aria-hidden="true">{share.share !== null ? <i style={{ width: `${Math.round(share.share * 100)}%` }} /> : null}</span>
                <b className={s.lookNum}>{r.value}</b>
              </>
            );
            return r.item && onOpenItem
              ? <button key={`${r.label}-${i}`} type="button" className={`${s.lookRow} ${s.lookOpen}`} onClick={() => onOpenItem(r.item as string)}>{inner}<span aria-hidden="true">›</span></button>
              : <div key={`${r.label}-${i}`} className={s.lookRow}>{inner}<span aria-hidden="true" /></div>;
          })}
          {rows.length > LOOK_ROWS ? <button type="button" className={s.lnk} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${num(rows.length)}`}</button> : null}
        </div>
      ) : null}
    </section>
  );
}
