"use client";

import { useMemo, type ReactNode } from "react";
import { buildingsOf, currentBuilding, progressOf, type PlanCounts } from "@/lib/productionPlan/planners";
import BuildingView from "./BuildingView";
import { buildingKey, buildingPatch, noun } from "./dashboardFacts";
import { STATE_COLOR, STATE_LABEL, usePlan } from "./planStore";
import css from "./BuildingStage.module.css";

const PARTS = ["cast", "released", "planned", "repair", "suggested"] as const;
const pct = (c: PlanCounts) => (c.total ? Math.round((c.cast / c.total) * 100) : 0);
const words = (c: PlanCounts) => `${c.cast} cast, ${c.released + c.planned} planned${c.suggested ? `, ${c.suggested} suggested` : ""}, ${c.none} to plan`;

/** The turning building with its name, the percent cast and one button per side. Shared by the Dashboard tile and the Need page. */
export default function BuildingStage({ empty }: { empty: ReactNode }) {
  const { data, ui, setUi, suggestions, visible } = usePlan();
  const list = useMemo(() => buildingsOf(data.items.filter((i) => visible(i))), [data.items, visible]);
  const building = currentBuilding(list, ui);
  const side = building && ui.side && building.sides.includes(ui.side) ? ui.side : null;
  const total = useMemo(() => (building ? progressOf(building.items, suggestions) : null), [building, suggestions]);
  const bySide = useMemo(() => (building ? building.sides.map((s) => ({ s, c: progressOf(building.items.filter((i) => i.side === s), suggestions) })) : []), [building, suggestions]);

  if (!building || !total) return <div className={css.empty}>{empty}</div>;
  return (
    <div className={css.stage} data-guide="plan.building">
      <BuildingView building={building} side={side} onSide={(s) => setUi({ side: s })}>{(note) => <>
        <div className={css.pinned}>
          <h2>{building.label}</h2>
          <div className={css.num}>{pct(total)}%<small>cast, {total.cast} of {total.total} {noun(total.total, "piece")}</small></div>
          {list.length > 1 && (
            <select className={css.pick} aria-label="Building" data-guide="plan.building.pick" value={buildingKey(building)} onChange={(e) => { const p = buildingPatch(list, e.target.value); if (p) setUi(p); }}>
              {list.map((b) => <option key={buildingKey(b)} value={buildingKey(b)}>{b.label}</option>)}
            </select>
          )}
          {note && <p className={css.quiet}>{note}</p>}
        </div>
        {bySide.length > 0 && (
          <div className={css.sides} role="group" aria-label="Sides of the building">
            {bySide.map(({ s, c }) => (
              <button key={s} type="button" data-guide="plan.building.side" aria-pressed={side === s} aria-label={`${s}: ${pct(c)} percent cast. ${words(c)}`} data-tip={`${s}|${words(c)}`} onClick={() => setUi({ side: side === s ? null : s })}>
                <b><span>{s}</span><span>{pct(c)}%</span></b>
                <span className={css.met} aria-hidden="true">
                  {PARTS.filter((k) => c[k]).map((k) => <i key={k} title={STATE_LABEL[k]} style={{ flexGrow: c[k], background: STATE_COLOR[k] }} />)}
                </span>
              </button>
            ))}
          </div>
        )}
      </>}</BuildingView>
    </div>
  );
}

/** The one short next step when there is no building to draw. */
export function StageEmpty() {
  const { data, setUi } = usePlan();
  const none = data.items.length === 0;
  return (
    <>
      <h2>{none ? "No items yet" : "No building matches"}</h2>
      <span>{none ? "Make items from a released drawing and the building appears here." : "The filters hide every building."}</span>
      {!none && <button type="button" className={css.link} data-guide="plan.building.filters" onClick={() => setUi({ drawer: "filters" })}>Open Filters</button>}
    </>
  );
}
