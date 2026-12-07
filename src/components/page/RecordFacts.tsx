import { c } from "@/lib/theme";
import { CARD_SURFACE } from "@/components/ui/Card";
import s from "./RecordFacts.module.css";

export type RecordFact = { label: string; value: React.ReactNode };

/** The record page's header strip: a few key facts as small cards (callers pass at most four). */
/** `stack`: one fact per row on a small phone, for a strip that holds a control (the tender deal's Stage select) that needs the width. */
export default function RecordFacts({ facts, stack = false }: { facts: RecordFact[]; stack?: boolean }) {
  if (facts.length === 0) return null;
  return (
    <div className={stack ? "kpi-grid bpm-record-facts" : "kpi-grid"} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10, marginBottom: 14 }}>
      {facts.map((f) => (
        <div key={f.label} className={s.fact} style={CARD_SURFACE}>
          <div style={{ fontSize: 10.5, fontWeight: 700, color: c.hint, textTransform: "uppercase", letterSpacing: 0.5 }}>{f.label}</div>
          <div style={{ fontSize: 14, fontWeight: 600, color: c.ink, marginTop: 3, wordBreak: "break-word" }}>{f.value}</div>
        </div>
      ))}
    </div>
  );
}
