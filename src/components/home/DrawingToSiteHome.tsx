import type { ReactNode } from "react";
import Link from "next/link";
import { ROUTES } from "@/lib/constants";
import InfoTip from "@/components/ui/InfoTip";
import { tenderLinks } from "@/lib/tenderDesk/links";
import { HOME_TIPS } from "@/lib/home/tips";
import { askAbout, drawingsHref, homeHref, n0, productionHref, suggestions, weekLabel, type DtsData, type DtsProject } from "@/lib/home/dts";
import { AskAbout, AskBar, AskProvider } from "./HomeAsk";
import { HomeFilterLink } from "./HomeFilterLink";
import s from "./home.module.css";

// The PCBS-style "drawing to site" home: one line from the enquiry to the site, with the engineering queue, the late orders, what is due and the
// projects beneath it. BPMSquare figures open their list; D365 figures are read-only (no link) and only offer "Ask about this" and the project
// filter. Rendered by DrawingToSiteHomeClient, which holds the project filter in the browser (the ?project address is kept in step).

const Arrow = () => (<svg className={s.go} viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7 17L17 7M9 7h8v8" /></svg>);

const time = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
const dayLong = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const dueDay = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const money = (n: number, cur: string) => `${cur} ${n0(Math.round(n))}`;

function Card({ title, tip, tag, ask, children, className, guide }: { title: string; tip?: string; tag?: "D365" | "BPMSquare"; ask?: ReactNode; children: ReactNode; className?: string; guide: string }) {
  return (
    <section className={`${s.card} ${className ?? ""}`} data-guide={guide} aria-label={title}>
      <div className={s.cardHead}>
        <h2 className={s.cardTitle} style={{ margin: 0 }}>{title}</h2>
        {tip && <InfoTip label={title}>{tip}</InfoTip>}
        {tag === "D365" && <span className={`${s.tag} ${s.tagD365}`}>D365</span>}
        {ask}
      </div>
      {children}
    </section>
  );
}

function Step({ no, label, value, sub, href, d365, stuck, guide, last, fin }: { no: number; label: string; value: string; sub: string; href?: string; d365?: boolean; stuck?: boolean; guide: string; last?: string; fin?: boolean }) {
  const cls = `${s.step} ${d365 ? s.stepD365 : ""} ${stuck ? s.stepStuck : ""}`;
  const inner = (
    <>
      <span className={s.rail} aria-hidden="true"><span className={`${s.stepDot} ${d365 ? s.dotD365 : ""} ${fin ? s.dotFin : ""}`} /></span>
      {stuck && <span className={s.stuckLabel}>Stuck here</span>}
      <span className={s.stepLabel}><span className={s.stepNo}>{no}</span>{label}{d365 && <span className={`${s.tag} ${s.tagD365}`}>D365</span>}{href && <Arrow />}</span>
      <span className={s.stepValue}>{value}</span>
      <span className={s.stepSub}>{sub}</span>
      {last && (stuck ? <span className={s.latePill}>{last}</span> : <span className={s.stepSub}>{last}</span>)}
    </>
  );
  return href ? <Link href={href} className={cls} data-guide={guide}>{inner}</Link> : <div className={cls} data-guide={guide}>{inner}</div>;
}

export default function DrawingToSiteHome({ d }: { d: DtsData }) {
  const pid = d.project?.id ?? null;
  const filtered = !!d.project;
  const eng = d.engineering;
  const sortedProjects = [...d.projects].sort((a, b) => b.late - a.late || b.orders - a.orders);
  const shown = sortedProjects.slice(0, 3);
  if (d.project && !shown.some((p) => p.id === d.project!.id)) shown.splice(0, shown.length, d.project, ...shown.slice(0, 2));
  const asOfLabel = d.asOf ? `${new Date(d.asOf).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })} ${time(d.asOf)}` : null;
  const sug = suggestions(sortedProjects[0] ?? null, filtered);
  const receiptsHref = filtered && d.project ? `${ROUTES.siteReceipts}?q=${encodeURIComponent(d.project.name)}` : ROUTES.siteReceipts;
  const stateDot = d.state === "live" ? "" : d.state === "failed" ? s.dotBad : s.dotWarn;
  const stateWord = d.state === "live" ? "D365 copy" : d.state === "stale" ? "D365 copy is stale" : d.state === "failed" ? "Last D365 read failed" : d.state === "nothing_posted" ? "D365 read found nothing" : d.state === "off" ? "No D365 access" : "D365 not connected";
  const req = d.requirements;
  const pre = d.preAward;
  const hasPre = pre.enquiries !== null || pre.tenders !== null || pre.customerPos !== null;
  // One colour per status, the same in the bar and the legend: finished is green, the rest take the accent and amber in turn.
  const tone = new Map((d.orders?.statuses ?? []).map((x, i) => [x.status, x.finished ? "c3" : i % 2 ? "c2" : "c1"] as const));
  const overdue = d.late?.count ?? 0;
  const maxWeek = Math.max(1, overdue, ...(d.dueWeeks ?? []).slice(0, 4).map((w) => w.orders));

  return (
    <AskProvider>
      <div className={s.page} data-guide="home.root">
        <div className={s.head}>
          <div>
            <h1 className={s.title}>Drawing to site</h1>
            <div className={s.sub}>{dayLong(`${d.today}T12:00:00Z`)} · {n0(d.projects.length)} D365 projects</div>
          </div>
          <span className={s.grow} />
          {filtered && d.project ? (
            <HomeFilterLink href={homeHref(null)} className={`${s.pill} ${s.pillOn}`} ariaLabel={`Remove project filter ${d.project.erpId ?? d.project.ref ?? d.project.name}`} project={null} guide="home.filter.clear">
              {d.project.erpId ?? d.project.ref ?? d.project.name}{d.project.erpId && d.project.ref ? ` · ${d.project.ref}` : ""}
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </HomeFilterLink>
          ) : d.projects.length > 0 ? (
            <details className={s.picker} data-guide="home.filter.pick">
              <summary className={s.pill}>All projects<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg></summary>
              <div className={s.menu}>
                {sortedProjects.map((p) => (
                  <HomeFilterLink key={p.id} href={homeHref(p.id)} className={s.menuItem} project={p.id}><span className={s.menuRef}>{p.erpId ?? p.ref ?? p.name}</span><span className={s.projErp}>{p.name}</span><span className={s.projErp}>{p.erpId && p.ref ? p.ref : ""}</span></HomeFilterLink>
                ))}
              </div>
            </details>
          ) : null}
          <InfoTip label="Project filter">{HOME_TIPS.filter}</InfoTip>
          <span className={s.fresh} data-guide="home.freshness">
            <span className={`${s.dot} ${stateDot}`} aria-hidden="true" />
            {stateWord}{asOfLabel ? ` · ${asOfLabel}` : ""}{req?.loading ? " · item requirements loading" : ""}
            {d.sample && " · sample"}
            <InfoTip label="D365 copy">{HOME_TIPS.freshness}</InfoTip>
          </span>
        </div>

        <section className={s.hero} data-guide="home.line" aria-label="The line">
          <div className={s.heroHead}>
            <h2 className={s.heroTitle}>The line</h2>
            <InfoTip label="The line">{HOME_TIPS.line}</InfoTip>
            <span className={s.grow} />
          {hasPre && (
            <div className={`${s.pre} ${filtered ? s.preDim : ""}`} data-guide="home.preaward" title={filtered ? "Before award is not tied to one project" : undefined}>
              <span>Before award</span>
              <InfoTip label="Before award">{HOME_TIPS.beforeAward}</InfoTip>
              {pre.enquiries !== null && <Link href={`${ROUTES.inbox}?status=new`} className={s.preLink} data-guide="home.pre.enquiries">Enquiries <b>{n0(pre.enquiries)}</b><Arrow /></Link>}
              {pre.tenders !== null && <><span aria-hidden="true">→</span><Link href={tenderLinks.tab} className={s.preLink} data-guide="home.pre.tenders">Tenders <b>{n0(pre.tenders.count)}</b><span className={s.small}>{money(pre.tenders.value, pre.tenders.currency)}</span><Arrow /></Link></>}
              {pre.customerPos !== null && <><span aria-hidden="true">→</span><Link href={pre.customerPos.dealId ? ROUTES.pipelineDetail(pre.customerPos.dealId) : ROUTES.pipeline} className={s.preLink} data-guide="home.pre.po">Customer PO <b>{n0(pre.customerPos.count)}</b><span className={s.small}>30 days</span><Arrow /></Link></>}
              {d.canProjects && <><span aria-hidden="true">→</span><Link href={ROUTES.contractProjects} className={s.preLink} data-guide="home.pre.projects">Contract projects <b>{n0(d.projectCount)}</b><Arrow /></Link></>}
            </div>
          )}
          </div>

          <div className={s.steps}>
            {eng && (
              <>
                <Step no={1} label="Drawings in" value={n0(eng.addedThisWeek)} sub="added this week" href={drawingsHref("week", pid)} guide="home.step.drawings" />
                <Step no={2} label="Engineer review" value={n0(eng.inReview)} sub="to review" last={eng.oldestReviewDays !== null && eng.inReview > 0 ? `oldest ${eng.oldestReviewDays} ${eng.oldestReviewDays === 1 ? "day" : "days"}` : undefined} href={drawingsHref("waiting", pid)} guide="home.step.review" />
                <Step no={3} label="Item + BOM" value={n0(eng.sent)} sub={`${n0(eng.bomWaiting)} waiting approval · ${n0(eng.notSent)} not sent`} href={drawingsHref(eng.bomWaiting > 0 || eng.notSent === 0 ? "d365" : "not_sent", pid)} guide="home.step.bom" />
              </>
            )}
            <div className={s.seam} aria-hidden="true"><span>BPMSquare</span><span className={s.arrow}>──────→</span><span>meets at the item code</span><span className={s.arrow}>──────→</span><span>D365</span></div>
            {d.orders && req && (
              <>
                <Step no={4} label="Item requirement" d365 value={req.loading || d.truncated ? `${n0(req.lines)}+` : n0(req.lines)} sub={req.loading ? `lines so far${req.linkedProjects ? ` · ${req.readProjects} of ${req.linkedProjects} projects read` : ""}` : "lines, all time"} href={pid ? `${ROUTES.contractProject(pid)}?tab=items` : ROUTES.contractProjects} guide="home.step.requirement" />
                <Step no={5} label="Production order" d365 stuck={d.orders.late > 0} value={n0(d.orders.open)} sub="open now" last={`${n0(d.orders.late)} late`} href={d.canProduction ? productionHref({ late: d.orders.late > 0, project: pid }) : undefined} guide="home.step.orders" />
                <Step no={6} label="Finished" d365 fin value={n0(d.orders.ended)} sub={`all time, of ${n0(d.orders.total)}${d.truncated ? "+" : ""} orders`} href={d.canProduction ? productionHref({ stage: 6, project: pid }) : undefined} guide="home.step.finished" />
              </>
            )}
            {d.canSite && d.siteReceiptsThisWeek !== null && <Step no={7} label="Site receipt" value={n0(d.siteReceiptsThisWeek)} sub="this week" href={receiptsHref} guide="home.step.site" />}
          </div>

          {d.orders && (
            <div className={s.split} data-guide="home.status">
              <b>{n0(d.orders.open)} open orders</b>
              <InfoTip label="Order status">{HOME_TIPS.status}</InfoTip>
              <div className={s.bar} role="img" aria-label={`Production orders by status: ${d.orders.statuses.map((x) => `${x.label} ${x.count}`).join(", ") || "none"}`}>
                {d.orders.statuses.filter((x) => x.count > 0).map((x) => <span key={x.status} className={`${s.seg} ${s[tone.get(x.status) ?? "c0"]}`} style={{ flex: x.count }} />)}
              </div>
              <ul className={s.legend}>
                {d.orders.statuses.map((x) => <li key={x.status}><span className={`${s.swatch} ${s[tone.get(x.status) ?? "c0"]}`} aria-hidden="true" />{x.label} <b>{n0(x.count)}</b></li>)}
              </ul>
              <span className={s.bay}>Table / Bay: not read from D365 yet</span>
              <AskAbout question={askAbout("status", d.project)} guide="home.ask.status" />
            </div>
          )}
          {!d.orders && <p className={s.empty}>{d.state === "off" ? "The D365 figures are not available to you." : "D365 figures appear once the read-back is connected."}</p>}
        </section>

        <div className={s.row2}>
          {d.ask ? (
            <Card title="Ask" tip={HOME_TIPS.ask} guide="home.card.ask">
              <AskBar projects={d.projects.map((p) => ({ id: p.id, ref: p.ref, erpId: p.erpId }))} projectId={pid} suggestions={sug} asOfLabel={asOfLabel} />
            </Card>
          ) : <div />}
          {eng && (
            <Card title="Engineering queue" tip={HOME_TIPS.eng} guide="home.card.eng">
              <div className={s.q}>
                <Link href={drawingsHref("waiting", pid)} className={s.qn} data-guide="home.eng.review">{n0(eng.inReview)}</Link>
                <Link href={drawingsHref("waiting", pid)} className={s.qt}><b>Drawings to review</b><span>{eng.next ? `Next: ${eng.next.label}` : "Nothing waiting"}</span></Link>
                {eng.next ? <Link href={`${ROUTES.drawing(eng.next.id)}?tab=extraction`} className={s.review} data-guide="home.eng.review_button">Review</Link> : <span />}
              </div>
              <Link href={drawingsHref("not_sent", pid)} className={s.q} data-guide="home.eng.not_sent"><span className={s.qn}>{n0(eng.notSent)}</span><span className={s.qt}><b>Not sent to D365</b><span>Released, item and BOM not created</span></span><Arrow /></Link>
              <Link href={drawingsHref("d365", pid)} className={s.q} data-guide="home.eng.bom"><span className={s.qn}>{n0(eng.bomWaiting)}</span><span className={s.qt}><b>BOM approvals waiting</b><span>Sent, waiting for approval in D365</span></span><Arrow /></Link>
            </Card>
          )}
        </div>

        <div className={s.row3}>
          {d.late && d.orders && (
            <Card title="Late" tip={HOME_TIPS.late} tag="D365" ask={<AskAbout question={askAbout("late", d.project)} guide="home.ask.late" />} guide="home.card.late">
              <div className={s.big}>{n0(d.late.count)}</div>
              <div className={s.bigSub}>{d.late.count === 1 ? "late production order" : "late production orders"} of {n0(d.late.ofOpen)} open</div>
              {!filtered && d.late.byProject.length > 0 && (
                <div className={s.lateBars}>
                  {d.late.byProject.map((p) => {
                    const sp = d.projects.find((x) => x.id === p.id);
                    return (
                      <HomeFilterLink key={p.id} href={homeHref(p.id)} className={s.lb} project={p.id} guide="home.late.project">
                        <span className={s.lbName}><b>{sp?.erpId ?? sp?.ref ?? p.label}</b>{sp?.name && <span>{sp.name}</span>}</span><span className={s.track}><span className={s.fill} style={{ width: `${Math.max(3, Math.round((p.late / Math.max(1, d.late!.count)) * 100))}%` }} /></span><b>{n0(p.late)}</b>
                      </HomeFilterLink>
                    );
                  })}
                  {d.late.others > 0 && <div className={s.lb}><span className={s.lbName}><b>Others</b></span><span className={s.track}><span className={s.fill} style={{ width: `${Math.max(3, Math.round((d.late.others / Math.max(1, d.late.count)) * 100))}%` }} /></span><b>{n0(d.late.others)}</b></div>}
                </div>
              )}
              {filtered && d.late.ofOpen > 0 && (
                <div className={s.lateBars}><div className={s.lb}><span className={s.lbName}><b>of open</b></span><span className={s.track}><span className={s.fill} style={{ width: `${Math.round((d.late.count / d.late.ofOpen) * 100)}%` }} /></span><b>{Math.round((d.late.count / d.late.ofOpen) * 100)}%</b></div></div>
              )}
              {d.late.oldest && <div className={s.oldest}>Oldest · order {d.late.oldest.orderRef}<br />{d.late.oldest.item ? `${d.late.oldest.item} · ` : ""}due {dueDay(d.late.oldest.due)}{d.late.oldest.status ? ` · ${d.late.oldest.status}` : ""}</div>}
            </Card>
          )}

          {d.dueWeeks && d.orders && (
            <Card title="Due next weeks" tip={HOME_TIPS.due} tag="D365" ask={<AskAbout question={askAbout("due", d.project)} guide="home.ask.due" />} guide="home.card.due">
              <div className={s.weeks} role="img" aria-label={`Open orders by delivery week: overdue ${overdue}, ${d.dueWeeks.slice(0, 4).map((w) => `${weekLabel(w.start)} ${w.orders}`).join(", ")}`}>
                <div className={s.week}><b>{n0(overdue)}</b><span className={s.col} style={{ height: `${Math.round((overdue / maxWeek) * 72)}px`, background: "var(--dts-warn-solid)" }} /></div>
                {d.dueWeeks.slice(0, 4).map((w) => (<div key={w.start} className={s.week}><b>{n0(w.orders)}</b><span className={s.col} style={{ height: `${Math.round((w.orders / maxWeek) * 72)}px` }} /></div>))}
              </div>
              <div className={s.weekLabels}><span>Overdue</span>{d.dueWeeks.slice(0, 4).map((w) => <span key={w.start}>{weekLabel(w.start)}</span>)}</div>
              {d.canProduction && overdue > 0 && <Link href={productionHref({ late: true, project: pid })} className={s.showAll} data-guide="home.due.overdue">See the overdue orders&nbsp;<Arrow /></Link>}
              <div className={s.oldest}>Orders by delivery week</div>
            </Card>
          )}

          {d.canProjects && (
            <Card title="Projects" tip={HOME_TIPS.projects} guide="home.card.projects">
              {shown.length === 0 && <p className={s.empty}>No project is linked to D365 yet.</p>}
              {shown.map((p) => <ProjectRow key={p.id} p={p} on={p.id === pid} canProduction={d.canProduction} />)}
              <Link href={d.canProduction ? `${ROUTES.productionOrders}?tab=project` : ROUTES.contractProjects} className={s.showAll} data-guide="home.projects.all">Show all {n0(d.projects.length)}&nbsp;<Arrow /></Link>
            </Card>
          )}
        </div>
        <div className={s.sub}><Link href="/?home=classic" data-guide="home.classic" style={{ textDecoration: "underline", textUnderlineOffset: 3 }}>Classic dashboard</Link></div>
      </div>
    </AskProvider>
  );
}

function ProjectRow({ p, on, canProduction }: { p: DtsProject; on: boolean; canProduction: boolean }) {
  const pct = p.endedShare === null ? null : Math.round(p.endedShare * 100);
  return (
    <div className={`${s.proj} ${on ? s.projOn : ""}`}>
      <HomeFilterLink href={homeHref(on ? null : p.id)} className={s.projMain} title={on ? "Remove the filter" : "Filter the page to this project"} project={on ? null : p.id} guide="home.project.filter">
        <span className={s.projTop}><span className={s.projRef}>{p.erpId ?? p.ref ?? p.name}</span>{p.erpId && p.ref && <span className={s.projErp} title="Linked CRM project">{p.ref}</span>}{p.late > 0 && <span className={s.lateTag}>{n0(p.late)} late</span>}</span>
        <span className={s.projName}>{p.name}{p.customer ? ` · ${p.customer}` : ""}</span>
        {pct !== null && <span className={s.projProg}><span className={s.track}><span className={`${s.fill} ${s.fillOk}`} style={{ width: `${pct}%` }} /></span><span>{pct}% · {n0(p.open)} open</span></span>}
      </HomeFilterLink>
      <Link href={canProduction ? productionHref({ project: p.id }) : ROUTES.contractProject(p.id)} className={s.projOpen} aria-label={`Open ${p.erpId ?? p.ref ?? p.name}`} title={canProduction ? "Open its production orders" : "Open the project"} data-guide="home.project.open"><Arrow /></Link>
    </div>
  );
}
