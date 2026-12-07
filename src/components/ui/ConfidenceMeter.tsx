import s from "./ConfidenceMeter.module.css";

/** How sure a reading is, as three bars. The words are always in the label, so colour is never the only signal. */
export default function ConfidenceMeter({ level, label }: { level: "high" | "medium" | "low"; label?: string }) {
  const n = level === "high" ? 3 : level === "medium" ? 2 : 1;
  return (
    <span className={`${s.meter} ${s[level]}`} role="img" aria-label={label ?? `Confidence: ${level}`}>
      {[1, 2, 3].map((i) => <i key={i} className={`${s.bar} ${i <= n ? s.on : ""}`} />)}
    </span>
  );
}
