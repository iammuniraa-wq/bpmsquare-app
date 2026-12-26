import s from "./StepBar.module.css";

export type StepDef = {
  id: string;
  label: string;
  /** A second line under the label (who signed). Shown by a bar that wraps. */
  note?: string | null;
  status: "done" | "current" | "todo";
  /** An explanation behind an "i" next to the bar, never inside a step. */
  guide?: string;
};

/**
 * A numbered step bar: done steps carry a tick, the current one is marked for assistive tech (aria-current="step"). With `onSelect` a done or
 * current step is a button; a step still to come is plain text. Words are kept under 700 px only for the current step.
 */
export default function StepBar({ steps, onSelect, label = "Steps", wrap }: { steps: StepDef[]; onSelect?: (id: string) => void; label?: string; wrap?: boolean }) {
  return (
    <ol className={wrap ? `${s.bar} ${s.wrap}` : s.bar} aria-label={label}>
      {steps.map((st, i) => {
        const inner = (
          <>
            <i className={s.dot} aria-hidden="true">
              {st.status === "done" ? <svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg> : i + 1}
            </i>
            <span className={s.words}>{st.label}{st.note ? <span className={s.note}>{st.note}</span> : null}</span>
            <span className="bpm-sr-only">{st.status === "done" ? " (done)" : st.status === "current" ? " (current step)" : ""}</span>
          </>
        );
        const pick = onSelect && st.status !== "todo";
        return (
          <li key={st.id} className={`${s.step} ${st.status === "current" ? s.current : st.status === "done" ? s.done : ""}`} aria-current={st.status === "current" ? "step" : undefined}>
            {pick ? <button type="button" className={s.item} onClick={() => onSelect(st.id)} data-guide={st.guide}>{inner}</button> : <span className={s.item}>{inner}</span>}
            {i < steps.length - 1 && <span className={s.join} aria-hidden="true" />}
          </li>
        );
      })}
    </ol>
  );
}
