"use client";

import { useMemo } from "react";
import { usePlan } from "./planStore";
import { dayName, weekLabel } from "./planUi";
import s from "./PlanScreen.module.css";
import v from "./PlanViews.module.css";

type Chip<T> = [T, string];
function Chips<T extends string | number | null>({ list, now, on, guide }: { list: Chip<T>[]; now: T; on: (v: T) => void; guide: string }) {
  return <div className={s.chips}>{list.map(([val, label]) => <button key={String(val)} type="button" aria-pressed={now === val} data-guide={`plan.filter.${guide}`} onClick={() => on(val)}>{label}</button>)}</div>;
}

export default function FiltersDrawer() {
  const { data, ui, setUi, suggestions } = usePlan();
  const hc = ui.view === "plan" && ui.board === "hollow_core";
  const board = ui.view === "plan" ? ui.board : "precast";
  const thick = useMemo(() => [...new Set(data.items.filter((i) => i.board === board && i.shape.thickness_mm).map((i) => i.shape.thickness_mm as number))].sort((a, b) => a - b), [data.items, board]);
  const strands = useMemo(() => [...new Set(data.items.filter((i) => i.board === "hollow_core" && i.shape.strands).map((i) => i.shape.strands as number))].sort((a, b) => a - b), [data.items]);
  const tables = useMemo(() => new Set(data.moulds.filter((m) => m.board === "precast" && m.table_no !== null).map((m) => m.table_no)).size, [data.moulds]);
  // Only projects that have pieces, and the one chosen: a workspace has many projects without a single element yet.
  const projects = useMemo(() => { const has = new Set(data.items.map((i) => i.project_id)); return data.projects.filter((p) => has.has(p.id) || p.id === ui.projectId); }, [data.items, data.projects, ui.projectId]);
  const fresh = (w: number) => suggestions.filter((x) => data.weeks[w]?.includes(x.plan_date)).length;
  return (
    <div className={v.fil}>
      <div><b>Week</b>
        <Chips guide="week" now={ui.week} on={(w) => setUi({ week: w })} list={data.weeks.map((_, i): Chip<number> => [i, `${weekLabel(data, i)}${fresh(i) ? ` (${fresh(i)} new)` : ""}`])} />
      </div>
      {hc && <div><b>Day</b><Chips guide="day" now={ui.day} on={(d) => setUi({ day: d })} list={(data.weeks[ui.week] ?? []).map((d): Chip<string> => [d, dayName(d, data.today)])} /></div>}
      <div><b>Project</b>
        <Chips guide="project" now={ui.projectId} on={(p) => setUi({ projectId: p })} list={[[null, "All"], ...projects.map((p): Chip<string | null> => [p.id, p.name])]} />
      </div>
      <div><b>Thickness</b>
        <Chips guide="thickness" now={ui.thickness} on={(t) => setUi({ thickness: t })} list={[[null, "All"], ...thick.map((t): Chip<number | null> => [t, `${t} mm`])]} />
      </div>
      {hc && (
        <div><b>Strands</b>
          {strands.length ? <Chips guide="strands" now={ui.strands} on={(n) => setUi({ strands: n })} list={[[null, "All"], ...strands.map((n): Chip<number | null> => [n, String(n)])]} />
            : <span className={s.note}>No slab has its strands yet.</span>}
        </div>
      )}
      {ui.view === "plan" && !hc && (
        <div><b>Show</b>
          <Chips guide="names" now={ui.names ? "names" : "all"} on={(m) => setUi({ names: m === "names" })} list={[["all", tables ? `All ${tables} tables` : "All tables"], ["names", "With names"]]} />
        </div>
      )}
    </div>
  );
}
