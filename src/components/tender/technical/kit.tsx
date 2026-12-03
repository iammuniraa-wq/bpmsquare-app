import InfoTip from "@/components/ui/InfoTip";
import StatusPill from "@/components/ui/StatusPill";
import { CARD_SURFACE } from "@/components/ui/Card";
import type { PillarKey } from "@/lib/theme";
import type { Tone } from "./view";
import s from "./technical.module.css";

// The small pieces the technical-bid screens share. No hooks, so a server render draws them as they are.

const PILL: Record<Exclude<Tone, "plain">, PillarKey> = { good: "teal", warn: "amber", bad: "red", info: "blue", ai: "purple" };
export const FILL: Record<Tone, string> = { good: "var(--teal)", warn: "var(--amberc)", bad: "var(--red)", info: "var(--blue)", ai: "var(--purple)", plain: "var(--hint)" };
const SOFT: Record<Tone, React.CSSProperties> = {
  good: { background: "var(--tealbg)", color: "var(--tealink)" },
  warn: { background: "var(--amberbg)", color: "var(--amberink)" },
  bad: { background: "var(--redbg)", color: "var(--redink)" },
  info: { background: "var(--bluebg)", color: "var(--blueink)" },
  ai: { background: "var(--purplebg)", color: "var(--purpleink)" },
  plain: { background: "var(--panel2)", color: "var(--muted)" },
};

export function Chip({ tone = "plain", label }: { tone?: Tone; label: string }) {
  return tone === "plain" ? <span className={s.chip}>{label}</span> : <StatusPill label={label} tone={PILL[tone]} />;
}

const PATHS = {
  check: <path d="m5 12 4.5 4.5L19 7" />,
  x: <path d="M6 6l12 12M18 6 6 18" />,
  alert: <><path d="M12 3 2 20h20z" /><path d="M12 10v4M12 17.5v.1" /></>,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
  spark: <path d="M12 3l2 6.5 6.5 2-6.5 2-2 6.5-2-6.5-6.5-2 6.5-2z" />,
  lock: <><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></>,
  doc: <><path d="M6 3h8l4 4v14H6z" /><path d="M14 3v4h4M9 12h6M9 16h6" /></>,
  chart: <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />,
  folder: <path d="M3 6h6l2 2h10v11H3z" />,
  users: <><circle cx="9" cy="8" r="3.5" /><path d="M3 20c.5-3.5 3-5 6-5s5.5 1.5 6 5" /><path d="M16 5.5a3 3 0 0 1 0 6M18 15c2 .7 3 2.3 3.3 5" /></>,
};
export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" style={{ flex: "none" }}>{PATHS[name]}</svg>;
}

export function IconDot({ icon, tone }: { icon: IconName; tone: Tone }) {
  return <span className={s.dot} style={SOFT[tone]}><Icon name={icon} size={17} /></span>;
}

export function Avatar({ name }: { name: string }) {
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join("");
  return <span className={s.avatar} aria-hidden="true">{initials || "?"}</span>;
}

export function Who({ name }: { name: string }) {
  if (!name) return <span className={s.sub}>No owner</span>;
  return <span style={{ display: "inline-flex", alignItems: "center", gap: 6, minWidth: 0 }}><Avatar name={name} /><span style={{ color: "var(--muted)", fontSize: 12.5 }}>{name}</span></span>;
}

export function DateBox({ text, tone }: { text: string; tone: Tone }) {
  return <span className={s.date} style={SOFT[tone]}>{text}</span>;
}

/** A segmented bar; `mark` (percent) is the pass mark. The sentence in `label` says in words what the colours show. */
export function Meter({ segments, mark, label }: { segments: { pct: number; tone: Tone }[]; mark?: number | null; label: string }) {
  return (
    <div className={s.meter} role="img" aria-label={label}>
      <div className={s.track}>
        {segments.filter((x) => x.pct > 0).map((x, i) => <span key={i} style={{ width: `${Math.min(100, x.pct)}%`, background: FILL[x.tone] }} />)}
      </div>
      {mark != null && mark >= 0 && mark <= 100 && <span className={s.mark} data-pass-mark="" style={{ left: `${mark}%` }} />}
    </div>
  );
}

export const pct = (part: number, whole: number) => (whole > 0 ? (part / whole) * 100 : 0);

export function Tile({ label, value, sub, info, children }: { label: string; value: React.ReactNode; sub?: string; info?: string; children?: React.ReactNode }) {
  return (
    <div className="bpm-card" style={{ ...CARD_SURFACE, padding: 14, minWidth: 0, display: "flex", flexDirection: "column", gap: 8 }}>
      <div className={s.label}>{label}{info && <InfoTip label={label}>{info}</InfoTip>}</div>
      <div style={{ display: "flex", alignItems: "baseline", flexWrap: "wrap", gap: 8 }}>
        <span className={s.big}>{value}</span>
        {sub && <span className={s.sub}>{sub}</span>}
      </div>
      {children}
    </div>
  );
}

export function ErrorLine({ message }: { message: string }) {
  return message ? <div role="alert" className={`${s.banner} ${s.err}`}>{message}</div> : null;
}

export function Segmented<T extends string>({ items, value, onChange, label, guide }: {
  items: readonly { id: T; label: string }[]; value: T; onChange: (id: T) => void; label: string; guide: string;
}) {
  return (
    <div className={s.segmented} role="group" aria-label={label} data-guide={guide}>
      {items.map((i) => (
        <button key={i.id} type="button" className={s.segment} aria-pressed={i.id === value} data-guide={`${guide}_${i.id}`} onClick={() => onChange(i.id)}>{i.label}</button>
      ))}
    </div>
  );
}
