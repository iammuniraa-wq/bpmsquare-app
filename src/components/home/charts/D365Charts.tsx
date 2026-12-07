import s from "../home.module.css";
import { n0, weekLabel } from "@/lib/home/dts";

// Small SVG charts for the D365 reporting home. Colours come from classes in home.module.css (theme variables), never from the data.

const SLICE = [s.cat0, s.cat1, s.cat2, s.cat3, s.cat4, s.cat5];

export type DonutItem = { key: string; label: string; count: number; finished: boolean };

export function foldSlices(items: DonutItem[], max = 6): DonutItem[] {
  const sorted = [...items].sort((a, b) => b.count - a.count);
  if (sorted.length <= max) return sorted;
  const rest = sorted.slice(max - 1);
  return [...sorted.slice(0, max - 1), { key: "__other", label: "Other", count: rest.reduce((t, x) => t + x.count, 0), finished: false }];
}

export function Donut({ items }: { items: DonutItem[] }) {
  const slices = foldSlices(items);
  const total = slices.reduce((t, x) => t + x.count, 0);
  const R = 40, C = 2 * Math.PI * R, GAP = 2;
  let acc = 0, ci = 0;
  const arcs = slices.map((x) => {
    const len = (x.count / total) * C;
    const cls = x.finished ? s.catFin : SLICE[ci++ % SLICE.length];
    const a = { x, cls, dash: `${Math.max(0.5, len - (slices.length > 1 ? GAP : 0))} ${C}`, off: -acc };
    acc += len;
    return a;
  });
  return (
    <div className={s.donutWrap}>
      <svg className={s.donut} viewBox="0 0 100 100" role="img" aria-label={`Production orders by D365 status, ${n0(total)} in total: ${slices.map((x) => `${x.label} ${n0(x.count)}`).join(", ")}`}>
        <circle cx="50" cy="50" r={R} fill="none" strokeWidth="14" className={s.donutTrack} />
        <g transform="rotate(-90 50 50)">
          {arcs.map((a) => <circle key={a.x.key} cx="50" cy="50" r={R} fill="none" strokeWidth="14" className={a.cls} strokeDasharray={a.dash} strokeDashoffset={a.off}><title>{`${a.x.label}: ${n0(a.x.count)}`}</title></circle>)}
        </g>
        <text x="50" y="49" textAnchor="middle" className={s.donutNum}>{n0(total)}</text>
        <text x="50" y="62" textAnchor="middle" className={s.donutCap}>orders</text>
      </svg>
      <ul className={s.donutLeg}>
        {arcs.map((a) => (
          <li key={a.x.key}><span className={`${s.sw} ${s.swFill} ${a.cls}`} aria-hidden="true" /><span className={s.donutLab}>{a.x.label}</span><b>{n0(a.x.count)}</b><span className={s.donutPct}>{Math.round((a.x.count / total) * 100)}%</span></li>
        ))}
      </ul>
    </div>
  );
}

export function Ring({ share, label }: { share: number | null; label: string }) {
  const R = 9, C = 2 * Math.PI * R, v = Math.max(0, Math.min(1, share ?? 0));
  return (
    <svg className={s.ring} viewBox="0 0 24 24" width="24" height="24" role="img" aria-label={label}>
      <circle cx="12" cy="12" r={R} fill="none" strokeWidth="4" className={s.donutTrack} />
      <circle cx="12" cy="12" r={R} fill="none" strokeWidth="4" className={s.catFin} strokeDasharray={`${v * C} ${C}`} transform="rotate(-90 12 12)" strokeLinecap="butt" />
    </svg>
  );
}

export type WeekPoint = { start: string; orders: number; requirements: number };

export function WeekLines({ weeks }: { weeks: WeekPoint[] }) {
  const W = 340, H = 170, L = 30, Rr = 14, T = 12, B = 26;
  const max = Math.max(1, ...weeks.map((w) => Math.max(w.orders, w.requirements)));
  const top = max <= 3 ? max : Math.ceil(max / 3) * 3;
  const n = weeks.length;
  const x = (i: number) => (n <= 1 ? (L + W - Rr) / 2 : L + (i * (W - L - Rr)) / (n - 1));
  const y = (v: number) => T + (1 - v / top) * (H - T - B);
  const path = (k: "orders" | "requirements") => weeks.map((w, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(w[k]).toFixed(1)}`).join(" ");
  const last = weeks[n - 1];
  const grid = [0, 1, 2, 3].map((g) => (top * g) / 3);
  const sum = weeks.map((w) => `${weekLabel(w.start)}: ${n0(w.orders)} orders, ${n0(w.requirements)} requirement lines`).join("; ");
  return (
    <svg className={s.lineSvg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Orders and requirement lines due per week for ${n} weeks. ${sum}`}>
      {grid.map((g) => (
        <g key={g}><line x1={L} x2={W - Rr} y1={y(g)} y2={y(g)} className={s.gridLine} /><text x={L - 5} y={y(g) + 3.5} textAnchor="end" className={s.axisTxt}>{Number.isInteger(g) ? n0(g) : g.toFixed(1)}</text></g>
      ))}
      <path d={path("orders")} className={`${s.lnPath} ${s.lnOrders}`} fill="none" />
      <path d={path("requirements")} className={`${s.lnPath} ${s.lnReq}`} fill="none" />
      {weeks.map((w, i) => (
        <g key={w.start} tabIndex={0} className={s.wkHit}>
          <title>{`Week of ${weekLabel(w.start)}: ${n0(w.orders)} orders due, ${n0(w.requirements)} requirement lines`}</title>
          <rect x={x(i) - (W - L - Rr) / (2 * Math.max(1, n - 1))} y={T} width={(W - L - Rr) / Math.max(1, n - 1)} height={H - T - B} fill="transparent" />
          <circle cx={x(i)} cy={y(w.orders)} r="4.5" className={s.dotOrders} />
          <circle cx={x(i)} cy={y(w.requirements)} r="4.5" className={s.dotReq} />
          <text x={x(i)} y={H - 8} textAnchor="middle" className={s.axisTxt}>{weekLabel(w.start)}</text>
        </g>
      ))}
      {last && <>
        <text x={x(n - 1) - 8} y={y(last.orders) - 9} textAnchor="end" className={s.lineLab}>Orders {n0(last.orders)}</text>
        <text x={x(n - 1) - 8} y={y(last.requirements) + (last.requirements === last.orders ? 18 : last.requirements < last.orders ? 18 : -9)} textAnchor="end" className={s.lineLab}>Req. lines {n0(last.requirements)}</text>
      </>}
    </svg>
  );
}
