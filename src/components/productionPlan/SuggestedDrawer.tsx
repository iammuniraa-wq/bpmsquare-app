"use client";

import { useMemo } from "react";
import InfoTip from "@/components/ui/InfoTip";
import { mouldLabel } from "@/lib/productionPlan/rules";
import type { Suggestion } from "@/lib/productionPlan/types";
import { usePlan } from "./planStore";
import { plural } from "./planUi";
import s from "./PlanScreen.module.css";
import v from "./PlanViews.module.css";

// The suggested plan, a group at a time. Nothing here is stored: Accept stores it, Leave out forgets it.

export default function SuggestedDrawer() {
  const { suggestions, mouldById, act } = usePlan();
  const groups = useMemo(() => {
    const by = new Map<string, Suggestion[]>();
    for (const x of suggestions) by.set(x.group, [...(by.get(x.group) ?? []), x]);
    return [...by];
  }, [suggestions]);
  return (
    <>
      <div className={s.row}>
        <h2>Suggested plan</h2>
        <button type="button" className={`${s.btn} ${s.sm} ${s.pri}`} data-guide="plan.suggested.all" onClick={() => void act.accept()}>Accept all</button>
      </div>
      <div>
        {groups.map(([key, list]) => {
          const names = [...new Set(list.map((x) => mouldById.get(x.mould_id)).filter((m) => !!m).map((m) => mouldLabel(m!)))];
          const moved = key === "moved", keys = list.map((x) => x.key);
          return (
            <div key={key} className={v.sug}>
              <span className={s.row} style={{ justifyContent: "flex-start", gap: 6 }}><b>{moved ? "Moved pieces" : list[0].group_label}</b><InfoTip label={moved ? "Moved pieces" : list[0].group_label}>{list[0].why}</InfoTip></span>
              <p>{plural(list.length, "piece")} on {names.length > 4 ? plural(names.length, "mould") : names.join(", ")}.</p>
              <div>
                <button type="button" className={`${s.btn} ${s.sm}`} data-guide="plan.suggested.accept" onClick={() => void act.accept(keys)}>Accept</button>
                {!moved && <button type="button" className={`${s.btn} ${s.sm} ${s.txt}`} data-guide="plan.suggested.drop" onClick={() => act.drop(keys)}>Leave out</button>}
              </div>
            </div>
          );
        })}
        {!groups.length && <p className={s.note}>Nothing is suggested.</p>}
      </div>
    </>
  );
}
