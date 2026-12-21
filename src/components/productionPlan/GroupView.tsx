"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import InfoTip from "@/components/ui/InfoTip";
import { buildingsOf, currentBuilding, groupItems } from "@/lib/productionPlan/planners";
import type { PlanItem } from "@/lib/productionPlan/types";
import { gapWords, groupPatch, lastCastDay, noun, scopeItems } from "./dashboardFacts";
import PieceThumb from "./PieceThumb";
import { lookOf, usePlan } from "./planStore";
import { VIEW_TIPS } from "./viewTips";
import css from "./GroupView.module.css";

const SHOWN = 40;
const wideQuery = "(min-width: 1301px)";
const subscribe = (cb: () => void) => { const q = window.matchMedia(wideQuery); q.addEventListener("change", cb); return () => q.removeEventListener("change", cb); };
const useWide = () => useSyncExternalStore(subscribe, () => window.matchMedia(wideQuery).matches, () => false);

/** The drawings still to plan, to scale, in groups that keep one mould set-up. Drag or tap a drawing to move it to another group. */
export default function GroupView() {
  const { data, ui, setUi, visible, itemById, act } = usePlan();
  const wide = useWide();
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());

  const list = useMemo(() => buildingsOf(data.items.filter((i) => visible(i))), [data.items, visible]);
  const building = currentBuilding(list, ui);
  const side = building && ui.side && building.sides.includes(ui.side) ? ui.side : null;
  const scope = useMemo(() => scopeItems(data.items.filter((i) => visible(i)), building, side), [data.items, visible, building, side]);
  const groups = useMemo(() => groupItems(scope, ui.castingDays), [scope, ui.castingDays]);

  const pieces = groups.reduce((s, g) => s + g.pieces, 0), moulds = groups.reduce((s, g) => s + g.moulds, 0);
  const last = lastCastDay(data.today, ui.castingDays, data.settings);
  const need = scope.reduce<string | null>((m, i) => (i.need_by && (!m || i.need_by < m) ? i.need_by : m), null);
  const gap = gapWords(last, need);
  const held = ui.pick?.kind === "item" ? itemById.get(ui.pick.itemId) ?? null : null;

  const putIn = (item: PlanItem, key: string) => {
    void act.saveItem(item.id, { group_key: groupPatch(item, key) });
    setUi({ pick: null });
  };

  return (
    <div className={css.desk}>
      <div className={css.tune}>
        <label className={css.range}>
          <span>Casting days</span>
          <input type="range" min={4} max={14} value={ui.castingDays} data-guide="plan.group.days" onChange={(e) => setUi({ castingDays: Number(e.target.value) })} />
          <b>{ui.castingDays}</b>
        </label>
        <span><b>{moulds} {noun(moulds, "mould")}</b> for {pieces} {noun(pieces, "piece")}</span>
        <span className={gap.late ? css.late : undefined}>{gap.text}</span>
        <InfoTip label="How moulds are counted">{VIEW_TIPS.moulds}</InfoTip>
      </div>

      {groups.map((g) => {
        const more = open.has(g.key) ? g.items : g.items.slice(0, SHOWN);
        return (
          <section key={g.key} className={`${css.grp} ${held ? css.target : ""}`} data-group={g.key} aria-label={g.label} onClick={(e) => { if (held && !(e.target as Element).closest("[data-drag]")) putIn(held, g.key); }}>
            <div>
              <h3>{g.label}</h3>
              <div className={css.big}>{g.moulds} {noun(g.moulds, "mould")}</div>
              <span className={css.note}>{g.items.length} {noun(g.items.length, "drawing")}, {g.pieces} {noun(g.pieces, "piece")}</span>
              {held && !g.items.some((i) => i.id === held.id) && <button type="button" className={css.here} data-guide="plan.group.here" onClick={() => putIn(held, g.key)}>Put {held.sku} here</button>}
            </div>
            <div className={css.lay}>
              {more.map((i) => (
                <button key={i.id} type="button" className={`${css.sheet} ${ui.pick?.kind === "item" && ui.pick.itemId === i.id ? css.pick : ""}`} data-guide="plan.group.drawing" data-drag={`item:${i.id}`} data-lens={`${i.id}|||`} aria-pressed={ui.pick?.kind === "item" && ui.pick.itemId === i.id} aria-label={`${i.sku}, ${i.remaining} ${noun(i.remaining, "piece")}. Press to pick it up, then press a group.`} onClick={() => setUi({ pick: ui.pick?.kind === "item" && ui.pick.itemId === i.id ? null : { kind: "item", itemId: i.id } })}>
                  <PieceThumb look={lookOf(i)} pxPerM={wide ? 15.5 : 13} />
                  <span>{i.sku} <em>×{i.remaining}</em></span>
                </button>
              ))}
              {!open.has(g.key) && g.items.length > SHOWN && <button type="button" className={css.more} data-guide="plan.group.showall" onClick={() => setOpen(new Set(open).add(g.key))}>Show all {g.items.length}</button>}
            </div>
          </section>
        );
      })}

      {groups.length === 0 && (
        <div className={css.empty}>
          <span>{scope.length === 0 ? "No drawings in this scope. Pick another side, or clear the filters." : "Everything here is on the board. Pick another side."}</span>
          <button type="button" className={css.go} data-guide="plan.group.next" onClick={() => setUi({ view: "need", drawer: "need" })}>Open Site need</button>
        </div>
      )}
    </div>
  );
}
