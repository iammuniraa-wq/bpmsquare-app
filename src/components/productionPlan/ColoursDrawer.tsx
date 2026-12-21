"use client";

import { usePlan } from "./planStore";
import v from "./PlanViews.module.css";

export default function ColoursDrawer() {
  const { data, ui } = usePlan();
  if (ui.view === "plan" && ui.board === "hollow_core") {
    return (
      <div className={v.keyw}>
        {data.projects.map((p, i) => <span key={p.id}><i className={v[`pj${i % 6}`]} />{p.name}</span>)}
        <span>Numbers are metres.</span>
      </div>
    );
  }
  const keys: [string, string][] = [["cast", "Cast"], ["sent", "Released"], ["plan", "Planned"], ["ghost", "Suggested"], ["repair", "Repair"], ["free", "Free or not planned"], ["down", "Mould down"], ["closed", "Plant closed"]];
  return (
    <div className={v.keyw}>
      {keys.map(([k, label]) => <span key={k}><i className={v[k]} />{label}</span>)}
      <span>Two moulds per table, A and B, for each day.</span>
    </div>
  );
}
