"use client";

import { useMemo, useState } from "react";
import InfoTip from "@/components/ui/InfoTip";
import { firstWeekday, isDown, mouldLabel } from "@/lib/productionPlan/rules";
import type { PlanMould } from "@/lib/productionPlan/types";
import MouldAdd from "./MouldAdd";
import MouldEditor from "./MouldEditor";
import MouldLinks from "./MouldLinks";
import { SCREEN_TIPS } from "./planTips";
import { usePlan } from "./planStore";
import { dayShort } from "./planUi";
import s from "./PlanScreen.module.css";
import v from "./PlanViews.module.css";

// The plant: the one place for moulds, working days and closed days. Moulds sit in a compact list by kind; pressing one opens it. The settings parts are
// for administrators; anyone who may edit the plan can mark a mould down.

const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const SHOWN_DAYS = 12;

export default function PlantDrawer() {
  const { data, mouldById, act } = usePlan();
  const [edit, setEdit] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [linking, setLinking] = useState(false);
  const [find, setFind] = useState("");
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [codes, setCodes] = useState<string | null>(null);
  const [date, setDate] = useState("");
  const [allDays, setAllDays] = useState(false);
  const admin = data.isAdmin, st = data.settings;

  const groups = useMemo(() => {
    const t = data.moulds.filter((m) => m.board === "precast" && m.table_no !== null).sort((a, b) => (a.table_no ?? 0) - (b.table_no ?? 0) || (a.slot ?? "").localeCompare(b.slot ?? ""));
    const nums = t.map((m) => m.table_no ?? 0);
    const range = nums.length ? (nums[0] === nums[nums.length - 1] ? `${nums[0]}` : `${nums[0]} to ${nums[nums.length - 1]}`) : "";
    return [
      { id: "tables", label: `Casting tables ${range}`.trim(), list: t },
      { id: "lines", label: "Hollow-core lines", list: data.moulds.filter((m) => m.board === "hollow_core").sort((a, b) => a.sort_order - b.sort_order) },
      { id: "other", label: "Other moulds", list: data.moulds.filter((m) => m.board === "precast" && m.table_no === null).sort((a, b) => a.sort_order - b.sort_order) },
    ].filter((g) => g.list.length);
  }, [data.moulds]);

  const editing = edit ? mouldById.get(edit) : undefined;
  if (editing) return <MouldEditor key={editing.id} mould={editing} onBack={() => setEdit(null)} />;
  if (adding) return <MouldAdd onBack={() => setAdding(false)} />;
  if (linking) return <MouldLinks onBack={() => setLinking(false)} />;

  const q = find.trim().toLowerCase();
  const pill = (m: PlanMould) => (
    <button key={m.id} type="button" className={`${!m.active ? v.off : ""} ${isDown(m, data.today) || (m.down_from !== null && m.down_from > data.today) ? v.downPill : ""}`} data-guide="plan.plant.mould" onClick={() => setEdit(m.id)}>
      {m.table_no !== null ? mouldLabel(m) : m.name}
    </button>
  );
  const first = firstWeekday(st.workingDays);
  const order = Array.from({ length: 7 }, (_, i) => (first + i) % 7);
  const toggleDay = (d: number) => {
    const next = st.workingDays.includes(d) ? st.workingDays.filter((x) => x !== d) : [...st.workingDays, d].sort((a, b) => a - b);
    if (!next.length) { act.say("The plant works at least one day a week."); return; }
    void act.saveSettings({ workingDays: next });
  };
  const upcoming = st.closedDays.filter((d) => d >= data.today);
  const typesNow = st.hollowCoreTypes.join(", ");
  const typesDirty = codes !== null && codes !== typesNow;

  return (
    <div className={v.plant}>
      <div className={v.headRow}>
        <h2>Plant <InfoTip label="Plant">{SCREEN_TIPS.plant}</InfoTip></h2>
        {typesDirty && <button type="button" className={`${s.btn} ${s.sm} ${s.pri}`} data-guide="plan.plant.save.types" onClick={() => void act.saveSettings({ hollowCoreTypes: codes!.split(/[,;\s]+/).map((x) => x.trim().toUpperCase()).filter(Boolean) }).then((ok) => ok && setCodes(null))}>Save</button>}
        {admin && !typesDirty && <button type="button" className={`${s.btn} ${s.sm}`} data-guide="plan.plant.add" onClick={() => setAdding(true)}>Add moulds</button>}
      </div>
      <section>
        <input className={s.find} placeholder="Find a mould" aria-label="Find a mould" value={find} data-guide="plan.plant.find" onChange={(e) => setFind(e.target.value)} />
        {groups.map((g) => {
          const list = g.list.filter((m) => !q || `${m.name} ${mouldLabel(m)}`.toLowerCase().includes(q));
          if (!list.length) return null;
          const shown = !!q || open[g.id];
          return (
            <div key={g.id} className={v.group}>
              <button type="button" aria-expanded={shown} data-guide="plan.plant.group" onClick={() => setOpen((o) => ({ ...o, [g.id]: !o[g.id] }))}><span>{g.label}</span><span className={s.note}>{list.length}</span></button>
              {shown && <div className={v.pills}>{list.map(pill)}</div>}
            </div>
          );
        })}
        {admin && groups.length > 0 && <button type="button" className={v.more} data-guide="plan.plant.link" onClick={() => setLinking(true)}>D365 tables: {data.moulds.filter((m) => m.erp_id).length} of {data.moulds.length} linked</button>}
        {!groups.length && <p className={s.note}>No moulds are set up yet.{admin ? " Use Add moulds." : ""}</p>}
      </section>
      <section>
        <h3>Working days</h3>
        <div className={s.chips} role="group" aria-label="Working days">
          {order.map((d) => <button key={d} type="button" aria-pressed={st.workingDays.includes(d)} disabled={!admin} data-guide="plan.plant.day" onClick={() => toggleDay(d)}>{WEEKDAY[d]}</button>)}
        </div>
      </section>
      <section>
        <h3>Closed days <InfoTip label="Closed days">{SCREEN_TIPS.closed}</InfoTip></h3>
        <div className={v.dates}>
          {(allDays ? upcoming : upcoming.slice(0, SHOWN_DAYS)).map((d) => (
            <span key={d}>{dayShort(d)}{admin && <button type="button" aria-label={`Open ${dayShort(d)} again`} data-guide="plan.plant.closed.remove" onClick={() => void act.saveSettings({ closedDays: st.closedDays.filter((x) => x !== d) })}>✕</button>}</span>
          ))}
          {!upcoming.length && <span className={s.note}>None</span>}
        </div>
        {!allDays && upcoming.length > SHOWN_DAYS && <button type="button" className={v.more} data-guide="plan.plant.closed.all" onClick={() => setAllDays(true)}>Show all {upcoming.length}</button>}
        {admin && (
          <div className={s.row} style={{ justifyContent: "flex-start" }}>
            <div className={v.field} style={{ flex: 1 }}><input type="date" aria-label="A day the plant is closed" value={date} min={data.today} data-guide="plan.plant.closed.date" onChange={(e) => setDate(e.target.value)} /></div>
            <button type="button" className={`${s.btn} ${s.sm}`} disabled={!date || st.closedDays.includes(date)} data-guide="plan.plant.closed.add" onClick={() => void act.saveSettings({ closedDays: [...st.closedDays, date].sort() }).then(() => setDate(""))}>Add</button>
          </div>
        )}
      </section>
      <section>
        <h3>Hollow-core types <InfoTip label="Hollow-core types">{SCREEN_TIPS.hollowTypes}</InfoTip></h3>
        {admin ? <div className={v.field}><input aria-label="Hollow-core type codes" value={codes ?? typesNow} placeholder="HC" data-guide="plan.plant.types" onChange={(e) => setCodes(e.target.value)} /></div> : <span className={s.note}>{typesNow || "None"}</span>}
      </section>
    </div>
  );
}
