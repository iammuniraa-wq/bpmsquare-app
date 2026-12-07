"use client";

import { useEffect, useState, type ReactNode } from "react";
import InfoTip from "@/components/ui/InfoTip";
import { D365_TIPS } from "@/lib/home/tips";
import { suggestions, homeHref, n0, productionHref, weekLabel } from "@/lib/home/dts";
import { viewOf, type D365Bundle, type D365Project } from "@/lib/home/d365";
import { AskBar, AskProvider } from "./HomeAsk";
import { HomeFilter, HomeFilterLink } from "./HomeFilterLink";
import s from "./home.module.css";

// The D365 reporting home: a project picker, four numbers and six views over the D365 read-back copy. The page arrives with every project's figures,
// so the picker (and a bar pressed in any card) switches every view instantly in the browser; the address is kept in step for reloads and links.

const dueDay = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const stamp = (iso: string) => `${new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })} ${new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" })}`;
const pct = (n: number | null) => (n === null ? "-" : `${Math.round(n * 100)}%`);
const rampStyle = (i: number, n: number) => ({ background: `color-mix(in srgb, var(--dts-accent) ${n <= 1 ? 100 : Math.round(35 + (65 * i) / (n - 1))}%, var(--dts-card))` });

const Arrow = () => (<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7 17L17 7M9 7h8v8" /></svg>);

type Link = { href: string; label: string } | null;

function ViewCard({ title, tip, guide, link, chart, table, empty, defaultMode = "chart", className }: {
  title: string; tip: string; guide: string; link: Link; chart: ReactNode; table: ReactNode; empty: string | null; defaultMode?: "chart" | "table"; className?: string;
}) {
  const [mode, setMode] = useState<"chart" | "table">(defaultMode);
  return (
    <section className={`${s.card} ${className ?? ""}`} data-guide={guide} aria-label={title}>
      <div className={s.cardHead}>
        <h2 className={s.cardTitle} style={{ margin: 0 }}>{title}</h2>
        <InfoTip label={title}>{tip}</InfoTip>
        {!empty && (
          <div className={s.toggle} role="group" aria-label={`${title} view`}>
            <button type="button" aria-pressed={mode === "chart"} onClick={() => setMode("chart")} data-guide={`${guide}.chart`}>Chart</button>
            <button type="button" aria-pressed={mode === "table"} onClick={() => setMode("table")} data-guide={`${guide}.table`}>Table</button>
          </div>
        )}
      </div>
      {empty ? <p className={s.empty}>{empty}</p> : mode === "chart" ? chart : <div className={s.tableWrap}>{table}</div>}
      {link && !empty && (
        <div className={s.cardFoot}>
          <a href={link.href} className={s.openLink} data-guide={`${guide}.open`}>{link.label}<Arrow /></a>
        </div>
      )}
    </section>
  );
}

function Legend({ items }: { items: { cls: string; label: string; value?: number; style?: object }[] }) {
  return (
    <ul className={s.leg}>
      {items.map((x) => <li key={x.label}><span className={`${s.sw} ${x.cls}`} style={x.style} aria-hidden="true" />{x.label}{x.value !== undefined && <> <b>{n0(x.value)}</b></>}</li>)}
    </ul>
  );
}

function ProjectLink({ p, selected, children, className, title }: { p: D365Project | { id: string }; selected: boolean; children: ReactNode; className: string; title?: string }) {
  return (
    <HomeFilterLink href={homeHref(selected ? null : p.id)} project={selected ? null : p.id} className={className} title={title} guide="home.d365.project">{children}</HomeFilterLink>
  );
}

export default function D365Home({ bundle }: { bundle: D365Bundle }) {
  const [pid, setPid] = useState<string | null>(bundle.initial);
  useEffect(() => {
    const back = () => setPid(new URL(window.location.href).searchParams.get("project"));
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, []);
  return (
    <HomeFilter.Provider value={setPid}>
      <Body bundle={bundle} pid={pid} />
    </HomeFilter.Provider>
  );
}

function Body({ bundle, pid }: { bundle: D365Bundle; pid: string | null }) {
  const { base } = bundle;
  const project = pid ? base.projects.find((p) => p.id === pid) ?? null : null;
  const sel = project?.id ?? null;
  const v = viewOf(bundle, sel);
  const read = !!base.asOf && base.state !== "off" && base.state !== "not_connected";
  const notRead = "Not read from D365 yet.";
  const canProd = bundle.canProduction;
  const prod = (f: { late?: boolean; stage?: number }, label: string): Link => (canProd ? { href: productionHref({ ...f, project: sel }), label } : null);
  const stateWord = base.state === "live" ? "D365 copy" : base.state === "stale" ? "D365 copy is stale" : base.state === "failed" ? "Last D365 read failed" : base.state === "nothing_posted" ? "D365 read found nothing" : base.state === "off" ? "No D365 access" : "D365 not connected";
  const sug = suggestions(base.projects[0] ? { ref: base.projects[0].ref, erpId: base.projects[0].erpId } : null, !!project);
  const asOfLabel = base.asOf ? stamp(base.asOf) : null;
  const dotCls = base.state === "live" ? "" : base.state === "failed" ? s.dotBad : s.dotWarn;
  const sorted = [...base.projects].sort((a, b) => b.late - a.late || b.orders - a.orders);

  // 3: requirement progress per project, top five. A chosen project shows only itself.
  const [allProg, setAllProg] = useState(false);
  const progAll = sel ? base.progress.filter((p) => p.id === sel) : base.progress;
  const prog = allProg || sel ? progAll : progAll.slice(0, 5);
  // 4: open orders per project; the chosen project stays marked.
  const [allBy, setAllBy] = useState(false);
  const byAll = base.byProject;
  const by = allBy ? byAll : byAll.slice(0, 6).concat(sel && !byAll.slice(0, 6).some((b) => b.id === sel) ? byAll.filter((b) => b.id === sel) : []);
  const maxBy = Math.max(1, ...byAll.map((b) => b.open));
  // 6: snapshot, one row per project; a chosen project shows only itself.
  const [allSnap, setAllSnap] = useState(false);
  const snapAll = sel ? base.projects.filter((p) => p.id === sel) : base.projects;
  const snap = allSnap || sel ? snapAll : snapAll.slice(0, 8);
  const maxWeek = Math.max(1, ...v.weeks.map((w) => w.orders));
  const maxReq = Math.max(1, ...v.weeks.map((w) => w.requirements));
  const openStatuses = v.statuses.filter((x) => x.count > 0);
  const nonFin = v.statuses.filter((x) => !x.finished);
  const maxLate = Math.max(1, ...v.late.rows.map((r) => r.daysLate));

  const kpi = (label: string, tip: string, value: number, guide: string, late?: boolean) => (
    <div className={s.kpi} data-guide={guide}>
      <span className={s.kpiLabel}>{label}<InfoTip label={label}>{tip}</InfoTip></span>
      <span className={`${s.kpiValue} ${late && value > 0 ? s.kpiLate : ""}`}>{read ? n0(value) : "-"}</span>
    </div>
  );

  return (
    <AskProvider>
      <div className={s.page} data-guide="home.root">
        <div className={s.head}>
          <div>
            <h1 className={s.title}>D365 reporting</h1>
            <div className={s.pageSub}>{n0(base.projects.length)} D365 projects{base.truncated ? " · figures are of the rows kept (read limit reached)" : ""}</div>
          </div>
          <span className={s.grow} />
          {project ? (
            <HomeFilterLink href={homeHref(null)} className={`${s.pill} ${s.pillOn}`} ariaLabel={`Remove project filter ${project.label}`} project={null} guide="home.filter.clear">
              {project.label}{project.erpId && project.ref ? ` · ${project.ref}` : ""}
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </HomeFilterLink>
          ) : base.projects.length > 0 ? (
            <details className={s.picker} data-guide="home.filter.pick">
              <summary className={s.pill}>All projects<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg></summary>
              <div className={s.menu}>
                {sorted.map((p) => (
                  <HomeFilterLink key={p.id} href={homeHref(p.id)} className={s.menuItem} project={p.id}>
                    <span className={s.menuRef}>{p.label}</span><span className={s.projErp}>{p.name}</span><span className={s.projErp}>{p.erpId && p.ref ? p.ref : ""}</span>
                  </HomeFilterLink>
                ))}
              </div>
            </details>
          ) : null}
          <InfoTip label="Project filter">{D365_TIPS.picker}</InfoTip>
          <span className={s.fresh} data-guide="home.freshness">
            <span className={`${s.dot} ${dotCls}`} aria-hidden="true" />
            {stateWord}{asOfLabel ? ` · as of ${asOfLabel}` : ""}{base.sample ? " · sample" : ""}
            <InfoTip label="D365 copy">{D365_TIPS.freshness}</InfoTip>
          </span>
          {bundle.stale && <span className={s.stale} data-guide="home.stale">Stale</span>}
        </div>

        {bundle.ask && (
          <div className={`${s.card} ${s.asBar}`}>
            <AskBar projects={base.projects.map((p) => ({ id: p.id, ref: p.ref, erpId: p.erpId }))} projectId={sel} suggestions={sug} asOfLabel={asOfLabel} />
          </div>
        )}

        <div className={s.kpis} data-guide="home.d365.kpis">
          {kpi("Open production orders", D365_TIPS.kpiOpen, v.kpis.open, "home.kpi.open")}
          {kpi("Late orders", D365_TIPS.kpiLate, v.kpis.late, "home.kpi.late", true)}
          {kpi("Item requirement lines open", D365_TIPS.kpiReq, v.kpis.reqOpen, "home.kpi.requirements")}
          {kpi("Finished in the last 30 days", D365_TIPS.kpiFinished, v.kpis.finished30, "home.kpi.finished")}
        </div>

        <div className={s.views}>
          <ViewCard
            title="Production orders by D365 status" tip={D365_TIPS.status} guide="home.view.status" empty={!read ? notRead : openStatuses.length === 0 ? "No production orders for this selection." : null}
            link={prod({}, "Open orders")}
            chart={(
              <>
                <div className={s.stack} role="img" aria-label={`Production orders by status: ${openStatuses.map((x) => `${x.label} ${x.count}`).join(", ")}`}>
                  {openStatuses.map((x) => {
                    const i = nonFin.findIndex((n) => n.status === x.status);
                    return <span key={x.status} className={x.finished ? s.sFin : undefined} style={{ flex: x.count, ...(x.finished ? {} : rampStyle(i, nonFin.length)) }} title={`${x.label}: ${n0(x.count)}`} />;
                  })}
                </div>
                <Legend items={openStatuses.map((x) => { const i = nonFin.findIndex((n) => n.status === x.status); return { cls: x.finished ? s.sFin : "", style: x.finished ? undefined : rampStyle(i, nonFin.length), label: x.label, value: x.count }; })} />
              </>
            )}
            table={(
              <table className={s.tbl}><thead><tr><th>D365 status</th><th className={s.num}>Orders</th></tr></thead>
                <tbody>{openStatuses.map((x) => <tr key={x.status}><td>{x.label}</td><td className={s.num}>{n0(x.count)}</td></tr>)}</tbody></table>
            )}
          />

          <ViewCard
            title="Late production orders" tip={D365_TIPS.late} guide="home.view.late" empty={!read ? notRead : null}
            link={prod({ late: true }, "Open late orders")}
            chart={(
              <>
                <div className={s.lateHero}><span className={s.big}>{n0(v.late.count)}</span><span className={s.bigSub}>late of {n0(v.kpis.open)} open</span></div>
                {v.late.rows.length === 0 ? <p className={s.empty} style={{ marginTop: 10 }}>Nothing is late.</p> : (
                  <div className={s.lateBars}>
                    {v.late.rows.map((r) => (
                      <div key={r.orderRef} className={s.lb} title={`${r.orderRef} · ${r.item ?? "no item"} · due ${dueDay(r.due)} · ${r.daysLate} days late · ${r.status ?? "no status"}`}>
                        <span className={s.lbName}><b>{r.orderRef}</b><span>{r.item ?? "no item"}</span></span>
                        <span className={s.track}><span className={s.fill} style={{ width: `${Math.max(2, (r.daysLate / maxLate) * 100)}%` }} /></span>
                        <span className={s.hval}>{n0(r.daysLate)} d</span>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
            table={(
              <table className={s.tbl}><thead><tr><th>Order</th><th>Item</th><th>Due</th><th className={s.num}>Days late</th><th>D365 status</th></tr></thead>
                <tbody>{v.late.rows.map((r) => <tr key={r.orderRef}><td>{r.orderRef}</td><td>{r.item ?? "-"}</td><td>{dueDay(r.due)}</td><td className={s.num}>{n0(r.daysLate)}</td><td>{r.status ?? "-"}</td></tr>)}</tbody></table>
            )}
          />

          <ViewCard
            title="Item requirements: open, in production, finished" tip={D365_TIPS.progress} guide="home.view.progress" empty={!read ? notRead : progAll.length === 0 ? "No requirement lines read for this selection yet." : null}
            link={prod({}, "Open orders")}
            chart={(
              <>
                {prog.map((p) => (
                  <ProjectLink key={p.id} p={p} selected={sel === p.id} className={`${s.hrow} ${sel === p.id ? s.hrowOn : ""}`} title={`${p.label}: ${n0(p.noOrder)} with no order, ${n0(p.inProduction)} in production, ${n0(p.finished)} finished`}>
                    <span className={s.hname}>{p.label}</span>
                    <span className={s.hbarWrap}><span className={s.hbar}>
                      {p.noOrder > 0 && <span className={s.sNo} style={{ flex: p.noOrder }} />}
                      {p.inProduction > 0 && <span className={s.sProd} style={{ flex: p.inProduction }} />}
                      {p.finished > 0 && <span className={s.sFin} style={{ flex: p.finished }} />}
                    </span></span>
                    <span className={s.hval}>{n0(p.requested)}</span>
                  </ProjectLink>
                ))}
                <Legend items={[{ cls: s.sNo, label: "No order yet" }, { cls: s.sProd, label: "In production" }, { cls: s.sFin, label: "Finished" }]} />
                {!sel && progAll.length > 5 && <button type="button" className={s.more} onClick={() => setAllProg(!allProg)} data-guide="home.view.progress.all">{allProg ? "Show fewer" : `Show all ${n0(progAll.length)}`}</button>}
              </>
            )}
            table={(
              <table className={s.tbl}><thead><tr><th>Project</th><th className={s.num}>Lines</th><th className={s.num}>No order</th><th className={s.num}>In production</th><th className={s.num}>Finished</th></tr></thead>
                <tbody>{progAll.map((p) => <tr key={p.id}><td>{p.label}</td><td className={s.num}>{n0(p.requested)}</td><td className={s.num}>{n0(p.noOrder)}</td><td className={s.num}>{n0(p.inProduction)}</td><td className={s.num}>{n0(p.finished)}</td></tr>)}</tbody></table>
            )}
          />

          <ViewCard
            title="Production orders by project" tip={D365_TIPS.byProject} guide="home.view.byproject" empty={!read ? notRead : byAll.length === 0 ? "No open production orders." : null}
            link={prod({}, "Open orders")}
            chart={(
              <>
                {by.map((b) => (
                  <ProjectLink key={b.id} p={b} selected={sel === b.id} className={`${s.hrow} ${sel === b.id ? s.hrowOn : ""}`} title={`${b.label}: ${n0(b.open)} open, ${n0(b.late)} late`}>
                    <span className={s.hname}>{b.label}</span>
                    <span className={s.hbarWrap} style={{ width: `${Math.max(3, (b.open / maxBy) * 100)}%` }}><span className={s.hbar}>
                      {b.open - b.late > 0 && <span className={s.sProd} style={{ flex: b.open - b.late }} />}
                      {b.late > 0 && <span className={s.sLate} style={{ flex: b.late }} />}
                    </span></span>
                    <span className={s.hval}>{n0(b.open)}{b.late > 0 ? ` · ${n0(b.late)} late` : ""}</span>
                  </ProjectLink>
                ))}
                <Legend items={[{ cls: s.sProd, label: "On time" }, { cls: s.sLate, label: "Late" }]} />
                {byAll.length > 6 && <button type="button" className={s.more} onClick={() => setAllBy(!allBy)} data-guide="home.view.byproject.all">{allBy ? "Show fewer" : `Show all ${n0(byAll.length)}`}</button>}
              </>
            )}
            table={(
              <table className={s.tbl}><thead><tr><th>Project</th><th className={s.num}>Open</th><th className={s.num}>Late</th></tr></thead>
                <tbody>{byAll.map((b) => <tr key={b.id}><td>{b.label}</td><td className={s.num}>{n0(b.open)}</td><td className={s.num}>{n0(b.late)}</td></tr>)}</tbody></table>
            )}
          />

          <ViewCard
            title="Due in the next 8 weeks" tip={D365_TIPS.due} guide="home.view.due" empty={!read ? notRead : null}
            link={prod({}, "Open orders")}
            chart={(
              <>
                <div className={s.wkRowLab}>Orders due</div>
                <div className={s.wk} style={{ height: 96 }}>
                  {v.weeks.map((w) => (
                    <div key={w.start} className={s.wkCell} title={`Week of ${weekLabel(w.start)}: ${n0(w.orders)} orders due`}>
                      <span>{n0(w.orders)}</span><span className={`${s.wkBar} ${s.wkOrders}`} style={{ height: `${(w.orders / maxWeek) * 64}px` }} />
                    </div>
                  ))}
                </div>
                <div className={s.wkRowLab}>Requirement lines</div>
                <div className={s.wk} style={{ height: 64 }}>
                  {v.weeks.map((w) => (
                    <div key={w.start} className={s.wkCell} title={`Week of ${weekLabel(w.start)}: ${n0(w.requirements)} requirement lines`}>
                      <span>{n0(w.requirements)}</span><span className={`${s.wkBar} ${s.wkReq}`} style={{ height: `${(w.requirements / maxReq) * 32}px` }} />
                    </div>
                  ))}
                </div>
                <div className={s.wk} style={{ marginTop: 6 }}>{v.weeks.map((w) => <span key={w.start} className={s.wkLab}>{weekLabel(w.start)}</span>)}</div>
                <Legend items={[{ cls: s.wkOrders, label: "Orders due" }, { cls: s.wkReq, label: "Requirement lines" }]} />
              </>
            )}
            table={(
              <table className={s.tbl}><thead><tr><th>Week of</th><th className={s.num}>Orders due</th><th className={s.num}>Requirement lines</th></tr></thead>
                <tbody>{v.weeks.map((w) => <tr key={w.start}><td>{weekLabel(w.start)}</td><td className={s.num}>{n0(w.orders)}</td><td className={s.num}>{n0(w.requirements)}</td></tr>)}</tbody></table>
            )}
          />

          <ViewCard
            title="Project snapshot" tip={D365_TIPS.snapshot} guide="home.view.snapshot" empty={!read ? notRead : snapAll.length === 0 ? "No D365 projects linked." : null} defaultMode="table"
            link={prod({}, "Open orders")} className={s.wide}
            chart={(
              <>
                {snap.map((p) => (
                  <ProjectLink key={p.id} p={p} selected={sel === p.id} className={`${s.hrow} ${sel === p.id ? s.hrowOn : ""}`} title={`${p.label}: ${pct(p.endedShare)} finished of ${n0(p.orders)} orders`}>
                    <span className={s.hname}>{p.label}</span>
                    <span className={s.track}><span className={`${s.fill} ${s.fillOk}`} style={{ width: `${Math.round((p.endedShare ?? 0) * 100)}%` }} /></span>
                    <span className={s.hval}>{pct(p.endedShare)}</span>
                  </ProjectLink>
                ))}
              </>
            )}
            table={(
              <>
                <table className={s.tbl}><thead><tr><th>Project</th><th>Customer</th><th className={s.num}>Requirement lines</th><th className={s.num}>Open orders</th><th className={s.num}>Late</th><th className={s.num}>Finished</th></tr></thead>
                  <tbody>{snap.map((p) => (
                    <tr key={p.id}>
                      <td><ProjectLink p={p} selected={sel === p.id} className="" title={p.name}>{p.label}</ProjectLink>{p.erpId && p.ref ? <span className={s.projErp}> · {p.ref}</span> : null}</td>
                      <td>{p.customer ?? "-"}</td><td className={s.num}>{n0(p.requirements)}</td><td className={s.num}>{n0(p.open)}</td><td className={s.num} style={p.late > 0 ? { color: "var(--dts-warn)", fontWeight: 700 } : undefined}>{n0(p.late)}</td><td className={s.num}>{pct(p.endedShare)}</td>
                    </tr>
                  ))}</tbody></table>
              </>
            )}
          />
        </div>
        {!sel && snapAll.length > 8 && (
          <button type="button" className={s.more} onClick={() => setAllSnap(!allSnap)} data-guide="home.view.snapshot.all">{allSnap ? "Show fewer projects" : `Show all ${n0(snapAll.length)} projects`}</button>
        )}
      </div>
    </AskProvider>
  );
}
