"use client";

import dynamic from "next/dynamic";
import { useMemo, useState } from "react";
import InfoTip from "@/components/ui/InfoTip";
import { buildingsOf, currentBuilding, progressOf } from "@/lib/productionPlan/planners";
import { buildingKey, buildingPatch, needSideFor, noun, scopeItems, sideWord } from "./dashboardFacts";
import { usePlan } from "./planStore";
import { VIEW_TIPS } from "./viewTips";
import css from "./NeedDrawer.module.css";

const ExcelImport = dynamic(() => import("./ExcelImport"), { ssr: false });
const SHOWN = 40;
const DAY = /^20\d\d-\d\d-\d\d$/;

/** The contents of the Site need drawer: which side the site needs next, by when, and what is left to plan of it. */
export default function NeedDrawer() {
  const { data, ui, setUi, suggestions, visible, act } = usePlan();
  const [excel, setExcel] = useState(false);
  const [draft, setDraft] = useState<{ k: string; v: string } | null>(null);
  const [setting, setSetting] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [sideName, setSideName] = useState("");
  const [all, setAll] = useState(false);
  const [working, setWorking] = useState(false);

  const list = useMemo(() => buildingsOf(data.items.filter((i) => visible(i))), [data.items, visible]);
  const building = currentBuilding(list, ui);
  const side = building && ui.side && building.sides.includes(ui.side) ? ui.side : null;
  const scope = useMemo(() => (building ? scopeItems(building.items, building, side) : []), [building, side]);
  const counts = useMemo(() => progressOf(scope, suggestions), [scope, suggestions]);
  const bySide = useMemo(() => (building ? building.sides.map((s) => ({ s, c: progressOf(building.items.filter((i) => i.side === s), suggestions) })) : []), [building, suggestions]);

  if (!building) {
    return (
      <>
        <h2>Site need</h2>
        <p className={css.next}>{data.items.length === 0 ? "No items yet. Make them from a released drawing." : "The filters hide every building."}</p>
        {data.items.length > 0 && <button type="button" className={css.btn} data-guide="plan.need.filters" onClick={() => setUi({ drawer: "filters" })}>Open Filters</button>}
      </>
    );
  }

  const needSide = needSideFor(building, side);
  const k = `${building.projectId}|${building.building}|${needSide}`;
  const need = needSide === null ? null : data.needs.find((n) => n.project_id === building.projectId && n.building === building.building && n.side === needSide)?.need_by ?? null;
  const dateValue = draft?.k === k ? draft.v : need ?? "";
  const toPlan = counts.none + counts.suggested;
  const groupable = scope.filter((i) => i.remaining > 0 && !i.lock).length;
  const noSides = building.sides.length === 0;

  const saveNeed = (needBy: string | null) => act.saveNeed({ project_id: building.projectId, building: building.building, side: needSide ?? "", need_by: needBy });
  const commit = async () => {
    if (!draft || draft.k !== k) return;
    const v = draft.v;
    setDraft(null);
    if (v === (need ?? "") || (v && !DAY.test(v)) || needSide === null) return;
    await saveNeed(v || null);
  };

  const shown = all ? building.items : building.items.slice(0, SHOWN);
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const apply = async () => {
    const name = sideName.trim().slice(0, 60);
    if (!name || !picked.size) return;
    setWorking(true);
    let done = 0;
    for (const id of picked) if (await act.saveItem(id, { side: name })) done++;
    setWorking(false);
    setPicked(new Set());
    act.say(`Side "${name}" set on ${done} ${noun(done, "item")}`);
  };

  return (
    <>
      <h2>Site need</h2>
      {list.length > 1 && (
        <select className={css.select} aria-label="Building" data-guide="plan.need.building" value={buildingKey(building)} onChange={(e) => { const p = buildingPatch(list, e.target.value); if (p) setUi(p); }}>
          {list.map((b) => <option key={buildingKey(b)} value={buildingKey(b)}>{b.label}</option>)}
        </select>
      )}

      {noSides ? (
        <div className={css.stack}>
          <p className={css.next}>No piece of this building has a side yet.</p>
          <button type="button" className={css.btn} data-guide="plan.need.wholebuilding" onClick={() => act.propose({ projectId: building.projectId, building: building.building, side: null })}>Plan the whole building</button>
        </div>
      ) : (
        <div className={css.four} role="group" aria-label="Sides of the building">
          <button type="button" aria-pressed={side === null} data-guide="plan.need.side.all" onClick={() => setUi({ side: null })}><b>All sides</b><small>{sideWord(progressOf(building.items, suggestions))}</small></button>
          {bySide.map(({ s, c }) => <button key={s} type="button" aria-pressed={side === s} data-guide="plan.need.side" onClick={() => setUi({ side: s })}><b>{s}</b><small>{sideWord(c)}</small></button>)}
        </div>
      )}

      <div className={css.date}>
        <span className={css.label}>Ready on site by<InfoTip label="Ready on site by">{VIEW_TIPS.readyBy}</InfoTip></span>
        <input type="date" aria-label="Ready on site by" data-guide="plan.need.date" disabled={needSide === null} value={dateValue} onChange={(e) => setDraft({ k, v: e.target.value })} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") void commit(); }} />
      </div>
      {needSide === null ? <p className={css.next}>Pick a side to set its date.</p> : need && <button type="button" className={css.text} data-guide="plan.need.clear" onClick={() => void saveNeed(null)}>Clear the date</button>}

      <div>
        <div className={css.big}>{toPlan} of {counts.total}</div>
        <span className={css.note}>{noun(counts.total, "piece")} {side ? "of this side " : "of the building "}still to plan</span>
      </div>

      {ui.view !== "group" && (
        <button type="button" className={`${css.btn} ${css.pri}`} data-guide="plan.need.group" disabled={groupable === 0} onClick={() => setUi({ view: "group", drawer: null })}>
          {groupable ? `Group ${groupable} ${noun(groupable, "drawing")}` : "Nothing left to plan"}
        </button>
      )}
      <button type="button" className={css.btn} data-guide="plan.need.excel" onClick={() => setExcel(true)}>Use my Excel list</button>

      <div className={css.rowT}>
        <button type="button" className={css.text} data-guide="plan.need.setside" aria-expanded={setting} onClick={() => setSetting(!setting)}>Set the side of several items</button>
        <InfoTip label="Set side">{VIEW_TIPS.setSide}</InfoTip>
      </div>
      {setting && (
        <div className={css.stack}>
          <div className={css.rowT}>
            <input className={css.name} list="pp-sides" placeholder="Side name" aria-label="Side name" data-guide="plan.need.sidename" value={sideName} maxLength={60} onChange={(e) => setSideName(e.target.value)} />
            <datalist id="pp-sides">{building.sides.map((s) => <option key={s} value={s} />)}</datalist>
            <button type="button" className={`${css.btn} ${css.pri}`} data-guide="plan.need.setside.apply" disabled={working || !picked.size || !sideName.trim()} onClick={() => void apply()}>Set side{picked.size ? ` (${picked.size})` : ""}</button>
          </div>
          <button type="button" className={css.text} data-guide="plan.need.setside.noside" onClick={() => setPicked(new Set(building.items.filter((i) => !i.side).map((i) => i.id)))}>Tick the ones with no side</button>
          <ul className={css.items}>
            {shown.map((i) => (
              <li key={i.id}>
                <label><input type="checkbox" data-guide="plan.need.setside.item" checked={picked.has(i.id)} onChange={() => toggle(i.id)} /><b>{i.sku}</b><small>{i.side ?? "no side"}</small></label>
              </li>
            ))}
          </ul>
          {!all && building.items.length > SHOWN && <button type="button" className={css.text} data-guide="plan.need.setside.all" onClick={() => setAll(true)}>Show all {building.items.length}</button>}
        </div>
      )}
      {excel && <ExcelImport onClose={() => setExcel(false)} />}
    </>
  );
}
