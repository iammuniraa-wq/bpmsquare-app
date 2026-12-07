"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { ROUTES, type AnalyticsMetricId } from "@/lib/constants";
import { statusLabel } from "@/lib/erpInsights/pure";
import { EI_TIPS } from "@/lib/erpInsights/tips";
import { isEiBlockId, type EiData, type ErpInsightsAnalytics } from "@/lib/erpInsights/types";
import { toneTokens } from "@/lib/ui/tone";
import InfoTip from "@/components/ui/InfoTip";
import { NOT_CONNECTED, NextStep } from "@/components/projectFinance/FinanceBits";
import s from "./erpInsights.module.css";

// The D365 insights blocks (features.erp_insights), read from AnalyticsData.erpInsights. They are in no default layout; a workspace adds them in Adapt.
// Everything here comes from the read-back tables, never the ERP, so every block says when it was read. Colour never carries a state alone: the
// state chip, the figure and the legend each say it in words. Nothing is drawn for a person who may not open Contract projects (data is null).

export const EI_BLOCK_IDS: ReadonlySet<string> = new Set(["ei_status", "ei_late", "ei_progress", "ei_by_project", "ei_due_weeks", "ei_snapshot"]);
export { isEiBlockId };

export type EiBlockSpec = { title: string; href?: string; info?: string; body: ReactNode };

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
/** A date with its year when it is not in the year of `ref` (an order due in 2024 must not read as this August). */
const dayInYear = (iso: string, ref: string | null) =>
  ref && iso.slice(0, 4) === ref.slice(0, 4) ? day(iso) : new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const time = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Where the figures came from and how old they are, in words: the source chip, "as of", Stale / Last read failed, Sample. */
export function SourceLine({ d }: { d: EiData }) {
  return (
    <div className={s.meta} data-guide="ei.source">
      <span className={s.chip}>D365</span>
      {d.asOf && <span>as of {day(d.asOf)} {time(d.asOf)}</span>}
      {d.state === "stale" && <span className={`${s.chip} ${s.chipWarn}`} style={{ color: toneTokens("warn").ink }}>Stale, last good read</span>}
      {d.state === "failed" && <span className={`${s.chip} ${s.chipWarn}`} style={{ color: toneTokens("bad").ink }}>Last read failed, showing the last good one</span>}
      {d.sample && <span className={s.chip}>Sample <InfoTip label="Sample data">{EI_TIPS.sample}</InfoTip></span>}
      {d.truncated && <span className={`${s.chip} ${s.chipWarn}`} style={{ color: toneTokens("warn").ink }}>Row limit reached <InfoTip label="Row limit">{EI_TIPS.truncated}</InfoTip></span>}
    </div>
  );
}

/** What a block says while there is nothing to show: Not connected with its one next step, or Nothing posted. Never a zero for "unknown". */
function emptyBody(d: EiData): ReactNode | null {
  if (d.state === "not_connected") {
    return (
      <div className={s.stack} data-guide="ei.not_connected">
        <div className={s.hero}>{NOT_CONNECTED}</div>
        <p className={s.quiet}><NextStep isAdmin={d.isAdmin} text="Connect the D365 read-back" plain="Needs the D365 read-back" /></p>
      </div>
    );
  }
  if (d.state === "nothing_posted") return <p className={s.quiet} role="status" data-guide="ei.nothing">Nothing read yet: the last read found no production orders.</p>;
  return null;
}

function ToggleFoot({ table, setTable }: { table: boolean; setTable: (v: boolean) => void }) {
  return <button type="button" className={s.toggle} aria-pressed={table} onClick={() => setTable(!table)} data-guide="ei.table_toggle">{table ? "Show chart" : "Show table"}</button>;
}

const RAMP = [0.28, 0.4, 0.52, 0.64, 0.76, 0.88, 1];

function StatusBlock({ d }: { d: EiData }) {
  const [table, setTable] = useState(false);
  const empty = emptyBody(d);
  if (empty) return <>{empty}</>;
  const total = d.statuses.reduce((t, x) => t + x.count, 0) || 1;
  const open = toneTokens("info").edge;
  const done = toneTokens("good").edge;
  const colour = (i: number, finished: boolean) => ({ background: finished ? done : open, opacity: finished ? 1 : RAMP[Math.min(i, RAMP.length - 1)] });
  return (
    <div className={s.stack} data-guide="ei.status">
      <SourceLine d={d} />
      <div className={s.hero}>{d.totalOrders}<span className={s.heroSub}> production orders</span></div>
      {table ? (
        <table className={s.table}>
          <thead><tr><th>Status</th><th className="num">Orders</th></tr></thead>
          <tbody>{d.statuses.map((x) => <tr key={x.status}><td>{x.label}{x.finished ? " (finished)" : ""}</td><td className="num">{x.count}</td></tr>)}</tbody>
        </table>
      ) : (
        <>
          <div className={s.bar} role="img" aria-label={`Production orders by status: ${d.statuses.map((x) => `${x.count} ${x.label}`).join(", ")}`}>
            {d.statuses.map((x, i) => <span key={x.status} className={s.seg} style={{ width: `${(x.count / total) * 100}%`, ...colour(i, x.finished) }} />)}
          </div>
          <ul className={s.legend}>
            {d.statuses.map((x, i) => <li key={x.status}><span className={s.swatch} style={colour(i, x.finished)} aria-hidden="true" />{x.label} <b className={s.mono}>{x.count}</b></li>)}
          </ul>
        </>
      )}
      <div className={s.foot}><ToggleFoot table={table} setTable={setTable} /></div>
    </div>
  );
}

function LateBlock({ d }: { d: EiData }) {
  const empty = emptyBody(d);
  if (empty) return <>{empty}</>;
  const bad = toneTokens("bad");
  return (
    <div className={s.stack} data-guide="ei.late">
      <SourceLine d={d} />
      <div className={s.hero} style={{ color: d.late.count > 0 ? bad.ink : undefined }}>
        {d.late.count}<span className={s.heroSub}> late {d.late.count === 1 ? "order" : "orders"}</span>
      </div>
      {d.late.count === 0 ? <p className={s.quiet} role="status">No open order is past its delivery date.</p> : (
        <ul className={s.rows}>
          {d.late.rows.map((r) => {
            const inner = (
              <>
                <span className={s.name}>{r.orderRef} · {r.projectLabel}{r.item ? ` · ${r.item}` : ""}</span>
                <span className={s.quiet}>due {dayInYear(r.due, d.asOf)}{r.status ? ` · ${statusLabel(r.status)}` : ""}</span>
                <span className={s.figure} style={{ color: bad.ink }}>{plural(r.daysLate, "day")} late</span>
              </>
            );
            return <li key={r.orderRef}>{r.projectId ? <Link className={s.row} href={ROUTES.contractProject(r.projectId)}>{inner}</Link> : <div className={s.row}>{inner}</div>}</li>;
          })}
        </ul>
      )}
    </div>
  );
}

function ProgressBlock({ d }: { d: EiData }) {
  const [all, setAll] = useState(false);
  const [table, setTable] = useState(false);
  const empty = emptyBody(d);
  if (empty) return <>{empty}</>;
  if (d.progress.length === 0) return <div className={s.stack}><SourceLine d={d} /><p className={s.quiet} role="status">No item requirements were read for the linked projects.</p></div>;
  const rows = all ? d.progress : d.progress.slice(0, 5);
  const done = toneTokens("good").edge;
  const mid = toneTokens("info").edge;
  return (
    <div className={s.stack} data-guide="ei.progress">
      <SourceLine d={d} />
      {table ? (
        <table className={s.table}>
          <thead><tr><th>Project</th><th className="num">Requested</th><th className="num">With an order</th><th className="num">Finished</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.id}><td>{r.label}</td><td className="num">{r.requested}</td><td className="num">{r.withOrder}</td><td className="num">{r.ended}</td></tr>)}</tbody>
        </table>
      ) : (
        <ul className={s.rows}>
          {rows.map((r) => (
            <li key={r.id}>
              <Link className={s.row} href={ROUTES.contractProject(r.id)}>
                <span className={s.name}>{r.label}</span>
                <span className={s.track} role="img" aria-label={`${r.ended} finished, ${r.withOrder} with an order, ${r.requested} requested`}>
                  <span style={{ width: `${(r.ended / r.requested) * 100}%`, background: done }} />
                  <span style={{ width: `${((r.withOrder - r.ended) / r.requested) * 100}%`, background: mid, opacity: 0.55 }} />
                </span>
                <span className={s.figure}>{r.ended} / {r.withOrder} / {r.requested}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <div className={s.foot}>
        <span className={s.quiet}>finished / with an order / requested</span>
        {d.progress.length > 5 && <button type="button" className={s.more} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${d.progress.length}`}</button>}
        <ToggleFoot table={table} setTable={setTable} />
      </div>
    </div>
  );
}

function ByProjectBlock({ d }: { d: EiData }) {
  const [all, setAll] = useState(false);
  const empty = emptyBody(d);
  if (empty) return <>{empty}</>;
  if (d.byProject.length === 0) return <div className={s.stack}><SourceLine d={d} /><p className={s.quiet} role="status">No project has an open production order.</p></div>;
  const rows = all ? d.byProject : d.byProject.slice(0, 5);
  const top = Math.max(...d.byProject.map((r) => r.open), 1);
  const bad = toneTokens("bad");
  const open = toneTokens("info").edge;
  return (
    <div className={s.stack} data-guide="ei.by_project">
      <SourceLine d={d} />
      <ul className={s.rows}>
        {rows.map((r) => (
          <li key={r.id}>
            <Link className={s.row} href={ROUTES.contractProject(r.id)}>
              <span className={s.name}>{r.label}</span>
              <span className={s.track} role="img" aria-label={`${r.open} open orders, ${r.late} late`}>
                <span style={{ width: `${(r.open / top) * 100}%`, background: open }} />
              </span>
              <span className={s.figure}>{r.open} open{r.late > 0 && <span style={{ color: bad.ink }}> · {r.late} late</span>}</span>
            </Link>
          </li>
        ))}
      </ul>
      {d.byProject.length > 5 && <div className={s.foot}><button type="button" className={s.more} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${d.byProject.length}`}</button></div>}
    </div>
  );
}

function DueWeeksBlock({ d }: { d: EiData }) {
  const [table, setTable] = useState(false);
  const empty = emptyBody(d);
  if (empty) return <>{empty}</>;
  const top = Math.max(...d.weeks.flatMap((w) => [w.requirements, w.orders]), 1);
  const none = d.weeks.every((w) => w.requirements === 0 && w.orders === 0);
  if (none) return <div className={s.stack}><SourceLine d={d} /><p className={s.quiet} role="status">Nothing falls due in the next eight weeks.</p></div>;
  const req = toneTokens("info").edge;
  const ord = toneTokens("good").edge;
  return (
    <div className={s.stack} data-guide="ei.due_weeks">
      <SourceLine d={d} />
      {table ? (
        <table className={s.table}>
          <thead><tr><th>Week of</th><th className="num">Requirements</th><th className="num">Orders</th></tr></thead>
          <tbody>{d.weeks.map((w) => <tr key={w.start}><td>{day(w.start)}</td><td className="num">{w.requirements}</td><td className="num">{w.orders}</td></tr>)}</tbody>
        </table>
      ) : (
        <>
          <ul className={s.rows}>
            {d.weeks.map((w) => (
              <li key={w.start} className={s.row} style={{ cursor: "default" }}>
                <span className={s.name}>Week of {day(w.start)}</span>
                <span className={s.stack} style={{ gap: 3 }} role="img" aria-label={`${w.requirements} requirements, ${w.orders} orders`}>
                  <span className={s.track}><span style={{ width: `${(w.requirements / top) * 100}%`, background: req }} /></span>
                  <span className={s.track}><span style={{ width: `${(w.orders / top) * 100}%`, background: ord }} /></span>
                </span>
                <span className={s.figure}>{w.requirements} / {w.orders}</span>
              </li>
            ))}
          </ul>
          <span className={s.quiet}>requirements / orders due</span>
        </>
      )}
      <div className={s.foot}><ToggleFoot table={table} setTable={setTable} /></div>
    </div>
  );
}

function SnapshotBlock({ d }: { d: EiData }) {
  const [all, setAll] = useState(false);
  const empty = emptyBody(d);
  if (empty) return <>{empty}</>;
  if (d.snapshot.length === 0) return <div className={s.stack}><SourceLine d={d} /><p className={s.quiet} role="status">No contract project is linked to a Finance & Operations project id yet.</p></div>;
  const rows = all ? d.snapshot : d.snapshot.slice(0, 5);
  const trend = (t: number | null) => (t === null ? "" : t === 0 ? "no change" : `${t > 0 ? "+" : ""}${t} vs last week`);
  return (
    <div className={s.stack} data-guide="ei.snapshot">
      <SourceLine d={d} />
      <ul className={s.rows}>
        {rows.map((r) => (
          <li key={r.id}>
            <Link className={s.row} href={ROUTES.contractProject(r.id)}>
              <span className={s.name}>{r.label}{r.customer ? ` · ${r.customer}` : ""}{r.contract ? ` · ${r.contract}` : ""}</span>
              <span className={s.quiet}>{plural(r.requirements, "requirement")} · {plural(r.orders, "order")}{trend(r.trend) ? ` · ${trend(r.trend)}` : ""}</span>
              <span className={s.figure}>{r.endedShare === null ? "No orders" : `${Math.round(r.endedShare * 100)} % finished`}</span>
            </Link>
          </li>
        ))}
      </ul>
      {d.snapshot.length > 5 && <div className={s.foot}><button type="button" className={s.more} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${d.snapshot.length}`}</button></div>}
    </div>
  );
}

export function eiBlockSpec(id: AnalyticsMetricId, data: ErpInsightsAnalytics): EiBlockSpec | null {
  if (!isEiBlockId(id) || data === null) return null;
  switch (id) {
    case "ei_status": return { title: "Production orders by status", href: ROUTES.contractProjects, info: EI_TIPS.status, body: <StatusBlock d={data} /> };
    case "ei_late": return { title: "Late production orders", href: ROUTES.contractProjects, info: EI_TIPS.late, body: <LateBlock d={data} /> };
    case "ei_progress": return { title: "Requested and produced", href: ROUTES.contractProjects, info: EI_TIPS.progress, body: <ProgressBlock d={data} /> };
    case "ei_by_project": return { title: "Production by project", href: ROUTES.contractProjects, info: EI_TIPS.byProject, body: <ByProjectBlock d={data} /> };
    case "ei_due_weeks": return { title: "Due in the next eight weeks", href: ROUTES.contractProjects, info: EI_TIPS.dueWeeks, body: <DueWeeksBlock d={data} /> };
    case "ei_snapshot": return { title: "Production snapshot by project", href: ROUTES.contractProjects, info: EI_TIPS.snapshot, body: <SnapshotBlock d={data} /> };
    default: return null;
  }
}
