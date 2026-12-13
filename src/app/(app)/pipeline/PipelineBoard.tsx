"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { c } from "@/lib/theme";
import { useCurrency } from "@/lib/tenant-context";
import { formatMoneyCompact } from "@/lib/currency";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import InfoTip from "@/components/ui/InfoTip";
import { Input, Select } from "@/components/ui/Input";
import { ROUTES, LOSS_REASONS, LOSS_REASON_LABEL, type OpportunityStageDef } from "@/lib/constants";
import { daysBetween, isClosedStage, outcomeForStage } from "@/lib/sales/opportunity";
import type { OpportunityRow } from "@/lib/sales/opportunityServer";
import css from "./PipelineBoard.module.css";

// The deals board (§4.5). Drag a card to another column to change its
// stage; dropping on a closed stage asks for the outcome (and a loss
// reason). Board and list are the same rows -- the toggle only changes
// the drawing. On a phone one stage shows at a time and a card's "Move"
// control stands in for dragging.

type Member = { user_id: string; name: string | null; email: string | null };
type KpiFilter = "soon" | "stuck" | null;

const CARDS_SHOWN = 5;
const SOON_DAYS = 7;
const STUCK_DAYS = 30;
const MS_DAY = 86_400_000;

const fmtDate = (s: string | null) => (s ? new Date(s).toLocaleDateString("en-IN", { day: "2-digit", month: "short" }) : "—");
const initials = (m: Member | undefined) => {
  const s = m?.name || m?.email || "?";
  return s.split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((x) => x[0]?.toUpperCase() ?? "").join("") || "?";
};
/** Whole days from today to a deadline (negative once past); null without a date. */
const daysTo = (date: string | null | undefined, todayKey: string): number | null => {
  if (!date) return null;
  const d = Date.parse(date.slice(0, 10)); const t = Date.parse(todayKey);
  return Number.isFinite(d) && Number.isFinite(t) ? Math.round((d - t) / MS_DAY) : null;
};

export default function PipelineBoard({ rows, stages, members, accounts, todayKey, currentUserId, cardExtra, closeLabel = "Close by", showClosedInitially = false, searchText, accountLabel = "Every account", deadlineOf, toolbarExtra }: {
  rows: OpportunityRow[];
  stages: OpportunityStageDef[];
  members: Member[];
  accounts: { id: string; name: string }[];
  todayKey: string;
  currentUserId: string;
  /** The card's deadline tag. Absent on the Deals board, which draws "Close by <date>"; the Tenders board draws the closing chip, tender number and room badge here instead. */
  cardExtra?: (r: OpportunityRow) => React.ReactNode;
  /** The word for the deal's expected close: tenders say "Bid ends". */
  closeLabel?: string;
  /** Open with the closed stages shown (a link from the dashboard to "the tenders we won" needs them). */
  showClosedInitially?: boolean;
  /** Extra words the search box matches (the tender number), besides title, account and ref. */
  searchText?: (r: OpportunityRow) => string;
  /** The "no filter" option of the account select ("Every client" on tenders). */
  accountLabel?: string;
  /** The date the "ending in 7 days" figure counts: the expected close by default; a tender's bid end lives on the tender, not the deal. */
  deadlineOf?: (r: OpportunityRow) => string | null;
  /** A control beside the filters (the Tenders tab's "Bids ending soon" button). */
  toolbarExtra?: React.ReactNode;
}) {
  const daysToClose = (r: OpportunityRow, today: string) => daysTo(deadlineOf ? deadlineOf(r) : r.expected_close, today);
  const cur = useCurrency();
  const money = (n: number) => formatMoneyCompact(n, cur, n >= 10_000_000 ? 2 : 1);
  const router = useRouter();
  const [view, setView] = useState<"board" | "list">("board");
  const [owner, setOwner] = useState("");
  const [account, setAccount] = useState("");
  const [query, setQuery] = useState("");
  const [kpi, setKpi] = useState<KpiFilter>(null);
  const [showClosed, setShowClosed] = useState(showClosedInitially);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [picked, setPicked] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overStage, setOverStage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [closing, setClosing] = useState<{ id: string; stage: string; outcome: "won" | "lost" | "dropped"; loss_reason: string; loss_note: string } | null>(null);
  const [local, setLocal] = useState<OpportunityRow[]>(rows);

  const memberById = useMemo(() => new Map(members.map((m) => [m.user_id, m])), [members]);
  const stageByValue = useMemo(() => new Map(stages.map((s) => [s.value, s])), [stages]);
  const base = local.filter((r) => (!owner || r.owner_id === owner) && (!account || r.account_id === account));
  const q = query.trim().toLowerCase();
  const searched = q ? base.filter((r) => [r.title, r.account_name, r.ref, searchText?.(r)].some((v) => (v ?? "").toLowerCase().includes(q))) : base;
  const isOpen = (r: OpportunityRow) => r.outcome === "open";
  const soonN = (r: OpportunityRow) => { const d = daysToClose(r, todayKey); return isOpen(r) && d !== null && d <= SOON_DAYS; };
  const stuckN = (r: OpportunityRow) => isOpen(r) && daysBetween(r.stage_since, todayKey) > STUCK_DAYS;
  const filtered = kpi === "soon" ? searched.filter(soonN) : kpi === "stuck" ? searched.filter(stuckN) : searched;
  const columns = stages.filter((s) => showClosed || !s.is_closed);

  // Summary figures come from the rows the owner/account selects leave, not from the search or the pressed cell.
  const openRows = base.filter(isOpen);
  const totalOpen = openRows.reduce((s, r) => s + Number(r.amount || 0), 0);
  const weighted = openRows.reduce((s, r) => s + Number(r.amount || 0) * (Number(r.probability ?? 0) / 100), 0);
  const openStages = new Set(openRows.map((r) => r.stage)).size;
  const soonRows = openRows.filter(soonN);
  const overdue = soonRows.filter((r) => (daysToClose(r, todayKey) ?? 0) < 0).length;
  const stuck = openRows.filter(stuckN).length;
  const yearAgo = Date.parse(todayKey) - 365 * MS_DAY;
  const decided = base.filter((r) => (r.outcome === "won" || r.outcome === "lost") && r.closed_at && Date.parse(r.closed_at.slice(0, 10)) >= yearAgo);
  const won = decided.filter((r) => r.outcome === "won").length;
  const winRate = decided.length > 0 ? Math.round((won / decided.length) * 100) : null;
  const soonWord = closeLabel === "Close by" ? "Closing in 7 days" : "Bids ending in 7 days";
  const phoneStage = picked && columns.some((s) => s.value === picked) ? picked : (columns.find((s) => filtered.some((r) => r.stage === s.value)) ?? columns[0])?.value;

  async function moveTo(id: string, stage: string, extra: Record<string, unknown> = {}) {
    setBusy(true); setError("");
    const before = local;
    setLocal((ls) => ls.map((r) => (r.id === id ? { ...r, stage, stage_since: new Date().toISOString(), ...(extra.outcome ? { outcome: extra.outcome as OpportunityRow["outcome"] } : {}) } : r)));
    try {
      const res = await fetch(`/api/opportunities/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ stage, ...extra }) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { setLocal(before); setError(j.error ?? "Could not move the deal"); return; }
      setLocal((ls) => ls.map((r) => (r.id === id ? { ...r, ...j, account_name: r.account_name, stage_since: r.stage_since } : r)));
      router.refresh();
    } catch { setLocal(before); setError("Network error"); } finally { setBusy(false); }
  }

  function requestMove(id: string, stage: string) {
    const row = local.find((r) => r.id === id);
    if (!row || row.stage === stage) return;
    if (isClosedStage(stages, stage)) {
      const implied = outcomeForStage(stages, stage);
      setClosing({ id, stage, outcome: implied === "open" ? "won" : implied, loss_reason: "price", loss_note: "" });
      return;
    }
    moveTo(id, stage, { outcome: "open" });
  }

  function onDrop(stage: string) {
    const id = dragId; setDragId(null); setOverStage(null);
    if (id) requestMove(id, stage);
  }

  const tag = (r: OpportunityRow) => {
    if (!r.expected_close) return null;
    const d = daysToClose(r, todayKey);
    const tone = !isOpen(r) || d === null ? "" : d <= 3 ? css.red : d <= SOON_DAYS ? css.amb : "";
    return <span className={`${css.tag} ${tone}`} data-guide="pipeline.board.deadline">{closeLabel} {fmtDate(r.expected_close)}</span>;
  };

  const card = (r: OpportunityRow) => {
    const m = memberById.get(r.owner_id ?? "");
    const days = daysBetween(r.stage_since, todayKey);
    const me = r.owner_id === currentUserId;
    return (
      <div key={r.id} className={`${css.card} ${dragId === r.id ? css.dragging : ""}`} draggable onDragStart={() => setDragId(r.id)} onDragEnd={() => { setDragId(null); setOverStage(null); }}>
        <div className={css.r1}>
          <span className={css.ref}>{r.ref ?? ""}</span>
          <span className={`${css.age} ${days > STUCK_DAYS ? css.stale : ""}`} title={`${days} day${days === 1 ? "" : "s"} in this stage`}>{days}d</span>
          <span className={css.moveWrap}>
            <span className={css.moveBtn} aria-hidden="true">⋯</span>
            <select className={css.moveSel} aria-label={`Move ${r.title} to another stage`} data-guide="pipeline.board.move" value={r.stage} onChange={(e) => requestMove(r.id, e.target.value)}>
              {stages.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
          </span>
        </div>
        <Link href={ROUTES.pipelineDetail(r.id)} className={css.title} title={r.title}>{r.title}</Link>
        <div className={css.acct}>{r.account_name ?? "—"}</div>
        <div className={css.hr} />
        <div className={css.r3}>
          <span className={css.amt}>{money(Number(r.amount || 0))}</span>
          <span className={css.prob} style={{ ["--p" as string]: `${Math.max(0, Math.min(100, r.probability ?? 0))}%` }}><i />{r.probability ?? 0}%</span>
          <span className={`${css.av} ${me ? css.me : ""}`} title={m?.name ?? m?.email ?? "Unassigned"}>{initials(m)}</span>
        </div>
        {(cardExtra || r.expected_close) && <div className={css.r4}>{cardExtra ? cardExtra(r) : tag(r)}</div>}
      </div>
    );
  };

  const kpiCell = (key: "soon" | "stuck", label: string, value: number, sub: string, tone: string, guide: string) => (
    <button type="button" className={`${css.kpi} ${value > 0 ? tone : ""} ${key === "stuck" ? css.kpiExtra : ""}`} aria-pressed={kpi === key} onClick={() => setKpi(kpi === key ? null : key)} data-guide={guide}>
      <span className={css.kpiLabel}>{label}</span>
      <span className={css.kpiValue}>{value}</span>
      <span className={css.kpiSub}>{sub}</span>
    </button>
  );

  return (
    <div className={css.root}>
      <div className={css.kpis} data-guide="pipeline.board.kpi">
        <div className={css.kpi} data-guide="pipeline.board.kpi.open">
          <span className={css.kpiLabel}>{closeLabel === "Close by" ? "Open deals" : "Open tenders"}</span>
          <span className={css.kpiValue}>{openRows.length}</span>
          <span className={css.kpiSub}>across {openStages} stage{openStages === 1 ? "" : "s"}</span>
        </div>
        <div className={css.kpi} data-guide="pipeline.board.kpi.value">
          <span className={css.kpiLabel}>Open value</span>
          <span className={css.kpiValue}>{money(totalOpen)}</span>
          <span className={css.kpiSub}>weighted {money(weighted)}</span>
        </div>
        {kpiCell("soon", soonWord, soonRows.length, overdue > 0 ? `${overdue} overdue` : "", css.warn, "pipeline.board.kpi.soon")}
        {kpiCell("stuck", `Stuck over ${STUCK_DAYS} days`, stuck, stuck > 0 ? "no stage change" : "", css.amber, "pipeline.board.kpi.stuck")}
        {winRate !== null && (
          <div className={`${css.kpi} ${css.kpiExtra}`} data-guide="pipeline.board.kpi.win">
            <span className={css.kpiLabel}>Win rate, 12 months</span>
            <span className={css.kpiValue}>{winRate}%</span>
            <span className={css.kpiSub}>{won} won of {decided.length}</span>
          </div>
        )}
      </div>

      <div className={css.tool}>
        <div className={css.seg} role="group" aria-label="View">
          {(["board", "list"] as const).map((v) => (
            <button key={v} type="button" className={css.segBtn} aria-pressed={view === v} onClick={() => setView(v)}>{v === "board" ? "Board" : "List"}</button>
          ))}
        </div>
        <Input className={css.search} type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={closeLabel === "Close by" ? "Search deal, account, ref…" : "Search tender, client, number…"} aria-label="Search the board" data-guide="pipeline.board.search" />
        <span className={css.spacer} />
        {toolbarExtra}
        <Select value={owner} onChange={(e) => setOwner(e.target.value)} aria-label="Owner" style={{ width: "auto" }}>
          <option value="">Every owner</option>
          {members.map((m) => <option key={m.user_id} value={m.user_id}>{m.name ?? m.email ?? m.user_id.slice(0, 8)}</option>)}
        </Select>
        <Select value={account} onChange={(e) => setAccount(e.target.value)} aria-label="Account" style={{ width: "auto" }}>
          <option value="">{accountLabel}</option>
          {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </Select>
        <label className={css.chk}>
          <input type="checkbox" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} /> Show closed
          <InfoTip label="Show closed">Closed stages (won, lost, dropped) join the board.</InfoTip>
        </label>
      </div>
      {error && <div style={{ background: "var(--err-bg)", border: "1px solid var(--err-line)", borderRadius: 8, padding: "8px 12px", fontSize: 12.5, color: "var(--err-ink)", marginBottom: 10 }}>{error}</div>}

      {view === "board" ? (
        <>
          <div className={css.pills} role="group" aria-label="Stage">
            {columns.map((s) => (
              <button key={s.value} type="button" className={css.pill} style={{ ["--c" as string]: s.color }} aria-pressed={phoneStage === s.value} onClick={() => setPicked(s.value)}>
                <i />{s.label} {filtered.filter((r) => r.stage === s.value).length}
              </button>
            ))}
          </div>
          <div className={css.board} style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(200px, 1fr))` }}>
            {columns.map((s) => {
              const inStage = filtered.filter((r) => r.stage === s.value);
              const value = inStage.reduce((sum, r) => sum + Number(r.amount || 0), 0);
              const share = !s.is_closed && totalOpen > 0 ? Math.round((value / totalOpen) * 100) : null;
              const open = expanded.has(s.value);
              const hidden = open ? 0 : Math.max(0, inStage.length - CARDS_SHOWN);
              return (
                <div
                  key={s.value}
                  className={`${css.col} ${overStage === s.value ? css.over : ""} ${busy ? css.busy : ""}`}
                  style={{ ["--c" as string]: s.color }}
                  data-selected={phoneStage === s.value}
                  onDragOver={(e) => { e.preventDefault(); if (overStage !== s.value) setOverStage(s.value); }}
                  onDragLeave={() => setOverStage((o) => (o === s.value ? null : o))}
                  onDrop={() => onDrop(s.value)}
                >
                  <div className={css.colHead}>
                    <div className={css.ch1}><span className={css.chName}>{s.label}</span><span className={css.chCount}>{inStage.length}</span></div>
                    <div className={css.ch2}><b>{money(value)}</b>{share !== null && <span>· {share}% of open</span>}</div>
                    {share !== null && <div className={css.share}><i style={{ width: `${share}%` }} /></div>}
                  </div>
                  <div className={css.cards}>
                    {(open ? inStage : inStage.slice(0, CARDS_SHOWN)).map(card)}
                    {inStage.length === 0 && <div className={css.empty}>Nothing here</div>}
                    {hidden > 0 && <button type="button" className={css.more} onClick={() => setExpanded((e) => new Set(e).add(s.value))}>Show {hidden} more</button>}
                  </div>
                </div>
              );
            })}
          </div>
        </>
      ) : (
        <div className={css.listWrap}>
          <table className={css.list}>
            <thead>
              <tr>
                {["Deal", "Account", "Stage", "Amount", "Prob.", "Owner", "Days", closeLabel].map((h, i) => (
                  <th key={h} className={i >= 3 && i <= 4 || i === 6 ? css.num : undefined}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.filter((r) => showClosed || !isClosedStage(stages, r.stage)).map((r) => {
                const s = stageByValue.get(r.stage);
                const m = memberById.get(r.owner_id ?? "");
                return (
                  <tr key={r.id}>
                    <td><Link href={ROUTES.pipelineDetail(r.id)} className={css.listName}>{r.title}</Link><div className={css.hint}>{r.ref}</div></td>
                    <td className={css.dim}>{r.account_name ?? "—"}</td>
                    <td><span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><span style={{ width: 8, height: 8, borderRadius: 999, background: s?.color ?? c.line }} />{s?.label ?? r.stage}</span></td>
                    <td className={css.num}>{money(Number(r.amount || 0))}</td>
                    <td className={css.num}>{r.probability ?? 0}%</td>
                    <td className={css.dim}>{m?.name ?? m?.email ?? "—"}</td>
                    <td className={`${css.num} ${css.dim}`}>{daysBetween(r.stage_since, todayKey)}</td>
                    <td className={css.dim}>{fmtDate(r.expected_close)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {closing && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.35)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 50 }} onClick={() => setClosing(null)}>
          <div style={{ width: 380, maxWidth: "calc(100vw - 32px)" }} onClick={(e) => e.stopPropagation()}>
            <Card padding={18}>
              <div style={{ fontSize: 14, fontWeight: 700, color: c.ink, marginBottom: 10 }}>Close this deal as…</div>
              <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
                {(["won", "lost", "dropped"] as const).map((o) => (
                  <Button key={o} size="sm" variant={closing.outcome === o ? "primary" : "secondary"} style={{ flex: 1, textTransform: "capitalize" }} onClick={() => setClosing({ ...closing, outcome: o })}>{o}</Button>
                ))}
              </div>
              {closing.outcome !== "won" && (
                <>
                  <Select value={closing.loss_reason} onChange={(e) => setClosing({ ...closing, loss_reason: e.target.value })} aria-label="Loss reason" style={{ marginBottom: 8 }}>
                    {LOSS_REASONS.map((r) => <option key={r} value={r}>{LOSS_REASON_LABEL[r]}</option>)}
                  </Select>
                  <Input value={closing.loss_note} onChange={(e) => setClosing({ ...closing, loss_note: e.target.value })} placeholder="What happened (optional)" style={{ marginBottom: 8 }} />
                </>
              )}
              <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                <Button variant="secondary" onClick={() => setClosing(null)}>Cancel</Button>
                <Button variant="primary" loading={busy} onClick={async () => { const cl = closing; setClosing(null); await moveTo(cl.id, cl.stage, { outcome: cl.outcome, ...(cl.outcome !== "won" ? { loss_reason: cl.loss_reason, loss_note: cl.loss_note || null } : {}) }); }}>Confirm</Button>
              </div>
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}
