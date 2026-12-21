"use client";

import { BOARD_LABEL, PLAN_VIEWS, PLAN_VIEW_LABEL, type BoardKind } from "@/lib/productionPlan/types";
import { useMainAction } from "./mainAction";
import { usePlan } from "./planStore";
import s from "./PlanScreen.module.css";

// The top bar: one line. Title, the four steps, the two boards, the filters in force, the one main button, full screen and fold. Folded, it is a thin
// tab in the middle; pressing the tab lets the bar down over the page until the mouse goes back to the page.

const BOARD_ICON: Record<BoardKind, React.ReactNode> = {
  precast: <svg className={s.boardIc} viewBox="0 0 24 18" aria-hidden="true"><rect x="3" y="1.5" width="18" height="15" rx="1" /><rect x="7" y="5" width="4" height="4" /><path d="M15 16.5v-6h3v6" /></svg>,
  hollow_core: <svg className={s.boardIc} viewBox="0 0 24 18" aria-hidden="true"><rect x="1.5" y="3" width="21" height="12" rx="2" /><ellipse cx="6" cy="9" rx="2" ry="3" /><ellipse cx="12" cy="9" rx="2" ry="3" /><ellipse cx="18" cy="9" rx="2" ry="3" /></svg>,
};

export default function TopBar({ peek, setPeek }: { peek: boolean; setPeek: (v: boolean) => void }) {
  const { ui, setUi, data } = usePlan();
  const main = useMainAction();
  const project = ui.projectId ? data.projects.find((p) => p.id === ui.projectId)?.name ?? "Project" : null;
  const title = ui.view === "plan" ? `Plan, ${BOARD_LABEL[ui.board].toLowerCase()}` : PLAN_VIEW_LABEL[ui.view];
  const filterable = ui.view === "plan" || ui.view === "dashboard";
  return (
    <>
      <button type="button" className={s.tab} aria-expanded={peek} data-guide="plan.bar.open" onClick={() => setPeek(!peek)}>
        {title}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
      </button>
      <header className={`${s.head} ${peek ? s.peek : ""}`} data-guide="plan.bar">
        <h1>Production plan</h1>
        <div className={`${s.seg} ${s.steps}`} role="group" aria-label="Step">
          {PLAN_VIEWS.map((v) => <button key={v} type="button" aria-pressed={ui.view === v} data-guide={`plan.step.${v}`} onClick={() => setUi({ view: v })}>{PLAN_VIEW_LABEL[v]}</button>)}
        </div>
        {ui.view === "plan" && (
          <div className={s.seg} role="group" aria-label="Board">
            {(Object.keys(BOARD_LABEL) as BoardKind[]).map((b) => <button key={b} type="button" aria-pressed={ui.board === b} data-guide={`plan.board.${b}`} onClick={() => setUi({ board: b, thickness: null })}>{BOARD_ICON[b]}{BOARD_LABEL[b]}</button>)}
          </div>
        )}
        <span className={s.acts}>
          {filterable && project && <button type="button" className={s.tag} data-guide="plan.tag.project" aria-label={`Remove filter ${project}`} onClick={() => setUi({ projectId: null })}>{project} ✕</button>}
          {filterable && ui.thickness && <button type="button" className={s.tag} data-guide="plan.tag.thickness" aria-label={`Remove filter ${ui.thickness} mm`} onClick={() => setUi({ thickness: null })}>{ui.thickness} mm ✕</button>}
          {filterable && ui.strands && <button type="button" className={s.tag} data-guide="plan.tag.strands" aria-label={`Remove filter ${ui.strands} strands`} onClick={() => setUi({ strands: null })}>{ui.strands} strands ✕</button>}
          {main && <button type="button" className={`${s.btn} ${s.pri}`} disabled={main.disabled} data-guide="plan.main" onClick={() => { setPeek(false); main.run(); }}>{main.label}</button>}
          <button type="button" className={`${s.btn} ${s.ic}`} data-guide="plan.full" aria-label={ui.full ? "Exit full screen" : "Full screen"} data-tip={ui.full ? "Exit full screen" : "Full screen"} onClick={() => { setPeek(false); setUi({ full: !ui.full }); }}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d={ui.full ? "M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" : "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"} /></svg>
          </button>
          <button type="button" className={`${s.btn} ${s.ic}`} data-guide="plan.fold" aria-label={ui.folded ? "Keep the bar open" : "Fold the bar"} data-tip={ui.folded ? "Keep the bar open" : "Fold the bar"} onClick={() => { setPeek(false); setUi({ folded: !ui.folded }); }}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d={ui.folded ? "M6 5h12M12 9v10M8 15l4 4 4-4" : "M6 15l6-6 6 6"} /></svg>
          </button>
        </span>
      </header>
    </>
  );
}
