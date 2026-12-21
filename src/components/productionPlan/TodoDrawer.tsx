"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { PlanItem } from "@/lib/productionPlan/types";
import PieceThumb from "./PieceThumb";
import { lookOf, usePlan } from "./planStore";
import s from "./PlanScreen.module.css";
import v from "./PlanViews.module.css";

// Pieces to plan (precast) or slabs to plan (hollow core). A piece is dragged onto the board, or tapped and then the place tapped. A piece whose drawing
// is locked is greyed with the reason; a piece with no size is marked, never given an invented one.

const SHOWN = 40;
const sizeKnown = (i: PlanItem) => (i.board === "hollow_core" ? !!i.shape.width_mm && !!i.shape.thickness_mm : !!i.shape.width_mm && !!i.shape.height_mm);
const metres = (list: readonly PlanItem[]) => Math.round(list.reduce((n, i) => n + i.remaining * ((i.shape.width_mm ?? 0) / 1000), 0));

export default function TodoDrawer() {
  const { data, ui, setUi, visible, act } = usePlan();
  const hc = ui.view === "plan" && ui.board === "hollow_core";
  const field = useRef<HTMLInputElement>(null);
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const shownNow = ui.drawer === "todo";
  useEffect(() => { if (shownNow && window.innerWidth > 860) field.current?.focus(); }, [shownNow]);

  const q = ui.find.trim().toLowerCase();
  const list = useMemo(() => data.items.filter((i) => i.board === (hc ? "hollow_core" : "precast") && i.remaining > 0 && visible(i) && `${i.sku} ${i.project_name}`.toLowerCase().includes(q))
    .sort((a, b) => Number(!!a.lock) - Number(!!b.lock) || (a.need_by ?? "9999").localeCompare(b.need_by ?? "9999") || a.sku.localeCompare(b.sku)), [data.items, hc, visible, q]);
  const groups = useMemo(() => {
    if (!hc) return [];
    const by = new Map<string, PlanItem[]>();
    for (const i of list) { const k = `${i.shape.thickness_mm ?? 0}|${i.shape.strands ?? 0}`; by.set(k, [...(by.get(k) ?? []), i]); }
    return [...by].sort((a, b) => a[0].localeCompare(b[0], "en", { numeric: true }));
  }, [hc, list]);

  const choose = (i: PlanItem) => {
    if (i.lock) return;
    const now = ui.pick?.kind === "item" && ui.pick.itemId === i.id;
    if (now) { setUi({ pick: null }); return; }
    setUi({ view: "plan", board: i.board, pick: { kind: "item", itemId: i.id }, drawer: null });
    act.say(hc ? "Now tap a line." : "Now tap a free place.", [{ label: "Open drawing", run: () => { setUi({ pick: null }); act.open({ itemId: i.id }); } }]);
  };

  const row = (i: PlanItem) => {
    const picked = ui.pick?.kind === "item" && ui.pick.itemId === i.id;
    return (
      <button key={i.id} type="button" className={`${v.todo} ${picked ? v.todoPick : ""} ${i.lock ? v.todoLocked : ""}`} aria-pressed={picked} data-guide="plan.todo.row" title={i.lock_why ?? undefined}
        {...(i.lock ? {} : { "data-drag": `${hc ? "line" : "item"}:${i.id}`, "data-lens": `${i.id}|||` })} onClick={() => choose(i)}>
        <span className={v.thumb}><PieceThumb look={lookOf(i)} pxPerM={hc ? 4 : 8.5} /></span>
        <span><b>{i.sku}</b><small className={v.one}>{hc && i.shape.width_mm ? `${(i.shape.width_mm / 1000).toFixed(1)} m, ` : ""}{i.project_name}</small>
          {(i.lock || !sizeKnown(i)) && <small>{[i.lock, !sizeKnown(i) && (i.lock ? "size not known" : "Size not known")].filter(Boolean).join(", ")}</small>}</span>
        <span className={v.q}>{i.remaining} of {i.pieces} left</span>
      </button>
    );
  };

  return (
    <>
      <h2>{hc ? "Slabs to plan" : "Pieces to plan"}</h2>
      <input ref={field} className={s.find} placeholder="Element or project" aria-label="Find an element" value={ui.find} data-guide="plan.todo.find" onChange={(e) => setUi({ find: e.target.value })} />
      <div>
        {hc ? groups.map(([k, items]) => {
          const [t, st] = k.split("|"), shown = open === k;
          return (
            <div key={k}>
              <button type="button" className={v.todo} aria-expanded={shown} data-guide="plan.todo.group" onClick={() => setOpen(shown ? null : k)}>
                <span><b>{Number(t) ? `${t} mm` : "Thickness not known"}, {Number(st) ? `${st} strands` : "strands not known"}</b>
                  <small>{items.reduce((n, i) => n + i.remaining, 0)} slabs, {metres(items)} m</small></span>
                <span className={v.q}>{shown ? "Hide" : "Open"}</span>
              </button>
              {shown && items.map(row)}
            </div>
          );
        }) : (all ? list : list.slice(0, SHOWN)).map(row)}
        {!list.length && <p className={s.note}>{data.items.some((i) => i.board === (hc ? "hollow_core" : "precast") && i.remaining > 0) ? "Nothing matches." : "Nothing left to plan."}</p>}
        {!hc && !all && list.length > SHOWN && <button type="button" className={v.more} data-guide="plan.todo.all" onClick={() => setAll(true)}>Show all {list.length}</button>}
      </div>
    </>
  );
}
