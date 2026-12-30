"use client";

import { useEffect, useRef, useState } from "react";
import type { Card } from "../modules/cardTypes";
import type { BuildingView } from "../modules/buildingView";
import { InfoTip } from "../host/ui";
import { dotsOf, settled, leaveOutId, leaveOutKind, leftOutLine, lookShare, sourceChip, splitComplete, splitProposal, type SplitMap } from "./buildingLogic";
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

export default function QuestionCard({ card, recommended, dots, undo, sourceCode, companies, confirm, busy, focus, onChoose, onLater, onUndo, onOpenItem }: {
  card: Card;
  recommended: boolean;
  dots: BuildingView["dots"];
  undo: BuildingView["undo"];
  /** The code of the company read from, for the chip of an option that takes its value from there. */
  sourceCode: string | null;
  /** The codes of the target companies: a split sends each value of a field to some of them. */
  companies: string[];
  /** What the bar understood: that option is ringed and Enter uses it. */
  confirm: { option: string; value: string | null; text: string } | null;
  busy: boolean;
  /** Move focus to the first option: after the user has answered something, not on the first paint. */
  focus: boolean;
  /** `card` is the id of this card, the one the person saw: the screen ignores an answer whose card is no longer in front. */
  onChoose: (card: string, option: string, value?: string, detail?: { except?: string[]; notThese?: string[]; map?: SplitMap }) => void;
  onLater: () => void;
  onUndo: () => void;
  onOpenItem?: (item: string) => void;
}) {
  const edit = card.edit;
  const [value, setValue] = useState(edit?.value ?? "");
  const [look, setLook] = useState(false);
  const [all, setAll] = useState(false);
  const [out, setOut] = useState<ReadonlySet<string>>(new Set());
  const [mapping, setMapping] = useState<{ option: string; map: SplitMap } | null>(null);
  const first = useRef<HTMLButtonElement>(null);
  const shownAt = useRef(0);
  const shape = `${card.id}|${card.options.map((o) => o.id).join(",")}`;
  useEffect(() => { shownAt.current = Date.now(); }, [shape]);
  const ready = () => settled(shownAt.current, Date.now());
  const len = value.length;
  const bad = !!edit && (len === 0 || len > edit.max);

  useEffect(() => {
    if (focus) first.current?.focus({ preventScroll: true });
  }, [focus, card.id]);

  const kind = leaveOutKind(card);
  const choose = (id: string) => {
    if (busy || !ready()) return;
    const o = card.options.find((x) => x.id === id);
    const proposal = o && card.rule === "split" ? splitProposal(o) : null;
    if (proposal) {
      if (mapping?.option === id) onChoose(card.id, id, undefined, { map: mapping.map });
      else if (splitComplete(proposal.map, companies)) onChoose(card.id, id, undefined, { map: proposal.map });
      else setMapping({ option: id, map: proposal.map });
      return;
    }
    onChoose(card.id, id, edit ? value : undefined, kind && out.size ? { [kind]: [...out] } : undefined);
  };
  const chooseRef = useRef(choose);
  chooseRef.current = choose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (busy || mapping || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || isField(e.target) || dialogOpen()) return;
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
  }, [busy, mapping, card.options, confirm, bad]);

  const rows = card.look ?? [];
  const tickable = kind !== null;
  const toggle = (id: string) => setOut((cur) => { const n = new Set(cur); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const fieldOption = card.rule === "split" ? card.options.find((o) => splitProposal(o)) : undefined;
  const setCo = (value: string, code: string) => setMapping((m) => {
    if (!m) return m;
    const cur = m.map[value] ?? [];
    return { ...m, map: { ...m.map, [value]: cur.includes(code) ? cur.filter((c) => c !== code) : [...cur, code] } };
  });
  // On a card whose rows can be left out, the summary rows (a floor and its count) stay on top and the list of rows is the part that pages.
  const lead = tickable ? rows.filter((r) => !leaveOutId(card, r)) : [];
  const list = tickable ? rows.filter((r) => leaveOutId(card, r)) : rows;
  const shown = [...lead, ...(all ? list : list.slice(0, LOOK_ROWS))];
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
      {mapping ? (
        <div className={s.mapBox} role="group" aria-label="Where each value goes">
          {Object.keys(mapping.map).map((v) => (
            <div key={v} className={s.mapRow}>
              <span className={s.mapVal}>{v}</span>
              <span className={s.mapCos}>
                {companies.map((c) => <button key={c} type="button" className={s.mapCo} aria-pressed={mapping.map[v].includes(c)} onClick={() => setCo(v, c)}>{c}</button>)}
              </span>
            </div>
          ))}
          <button type="button" className={`${s.opt} ${s.rec}`} disabled={busy || !splitComplete(mapping.map, companies)} onClick={() => choose(mapping.option)}><span className={s.optMain}><b>Use this</b></span></button>
        </div>
      ) : (
      <div className={s.opts}>
        {card.options.map((o, i) => {
          const chip = sourceChip(o.source, sourceCode);
          const rec = i === 0 && recommended;
          const ringed = confirm?.option === o.id;
          const subText = (i === 0 && tickable ? (card.rule === "finished" ? (out.size ? `${out.size} brought anyway` : null) : leftOutLine(out.size)) : null) ?? o.sub;
          return (
            <button
              key={o.id} ref={i === 0 ? first : undefined} type="button"
              className={`${s.opt} ${rec ? s.rec : ""} ${ringed ? s.ring : ""}`}
              disabled={busy || (i === 0 && bad)} aria-keyshortcuts={i === 0 ? "Enter" : String(i + 1)}
              data-option={o.id} onClick={() => choose(o.id)}
            >
              <span className={s.optMain}><b>{o.label}</b>{subText ? <small>{subText}</small> : null}</span>
              {chip ? <span className={s.chip}>{chip}</span> : null}
              <kbd className={s.kbd} aria-hidden="true">{i === 0 ? "Enter" : i + 1}</kbd>
            </button>
          );
        })}
      </div>
      )}
      {confirm ? <p className={s.understood} role="status">{confirm.text} Press Enter to use it.</p> : null}
      <div className={s.foot}>
        {rows.length ? <button type="button" className={s.lnk} aria-expanded={look} onClick={() => setLook(!look)}>Look inside{tickable && out.size ? ` · ${card.rule === "finished" ? `${out.size} brought anyway` : leftOutLine(out.size)}` : ""}</button> : null}
        {fieldOption && !mapping ? <button type="button" className={s.lnk} disabled={busy} onClick={() => { const pr = splitProposal(fieldOption); if (pr) setMapping({ option: fieldOption.id, map: pr.map }); }}>Change the mapping</button> : null}
        {mapping ? <button type="button" className={s.lnk} onClick={() => setMapping(null)}>Back</button> : null}
        {mapping ? <InfoTip label="the mapping">{TIPS.splitMap}</InfoTip> : null}
        {tickable && rows.length && look ? <InfoTip label="leaving rows out">{TIPS.leaveOut}</InfoTip> : null}
        {card.later ? <button type="button" className={s.lnk} disabled={busy} onClick={() => { if (ready()) onLater(); }}>Ask me later</button> : null}
        {undo ? <button type="button" className={s.lnk} disabled={busy} onClick={onUndo}>Undo: {undo.label}</button> : null}
      </div>
      {look && rows.length ? (
        <div className={s.look}>
          {shown.map((r, i) => {
            const share = lookShare(r.value);
            const lid = tickable ? leaveOutId(card, r) : null;
            const inner = (
              <>
                <span className={s.lookName}>{r.label}{r.note ? <small>{r.note}</small> : null}</span>
                <span className={s.lookBar} aria-hidden="true">{share.share !== null ? <i style={{ width: `${Math.round(share.share * 100)}%` }} /> : null}</span>
                <b className={s.lookNum}>{r.value}</b>
              </>
            );
            if (lid)
              return (
                <div key={`${r.label}-${i}`} className={`${s.lookRow} ${s.lookTick} ${r.item && onOpenItem && card.rule !== "finished" ? s.lookTickGo : ""}`}>
                  <label className={s.chk}><input type="checkbox" checked={!out.has(lid)} onChange={() => toggle(lid)} /><span className={s.srOnly}>Use {r.label}</span></label>
                  <span className={s.lookName}>{r.label}{r.note ? <small>{r.note}</small> : null}</span>
                  <b className={s.lookNum}>{r.value}</b>
                  {r.item && onOpenItem && card.rule !== "finished" ? <button type="button" className={s.lookGo} aria-label={`Open ${r.label}`} onClick={() => onOpenItem(r.item as string)}>›</button> : null}
                </div>
              );
            return r.item && onOpenItem
              ? <button key={`${r.label}-${i}`} type="button" className={`${s.lookRow} ${s.lookOpen}`} onClick={() => onOpenItem(r.item as string)}>{inner}<span aria-hidden="true">›</span></button>
              : <div key={`${r.label}-${i}`} className={s.lookRow}>{inner}<span aria-hidden="true" /></div>;
          })}
          {list.length > LOOK_ROWS ? <button type="button" className={s.lnk} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${num(list.length)}`}</button> : null}
        </div>
      ) : null}
    </section>
  );
}
