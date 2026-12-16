"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useRichUi } from "@/lib/tenant-context";
import { c } from "@/lib/theme";
import Card from "@/components/ui/Card";
import SidePanel from "@/components/ui/SidePanel";
import InfoTip from "@/components/ui/InfoTip";
import ClosingChip from "@/components/tender/ClosingChip";
import { ROUTES, type OpportunityStageDef } from "@/lib/constants";
import { TENDER_CLOSING_SOON_DAYS, closingSoon, closingState, tenderIsLive } from "@/lib/tender/rules";
import { TENDER_TIPS } from "@/lib/tender/tips";
import { applyTenderFilter, parseTenderFilter, tenderFilterActive, type TenderFilter } from "@/lib/tender/filters";
import { TENDERS_TAB } from "@/lib/tenderDesk/links";
import type { TenderBoardRow } from "@/lib/tender/views";
import PipelineBoard from "./PipelineBoard";
import css from "./PipelineBoard.module.css";

type Member = { user_id: string; name: string | null; email: string | null };

/** "3 new in Room": shown only when there is something unread. */
function RoomBadge({ n }: { n?: number }) {
  if (!n || n <= 0) return null;
  return (
    <span data-guide="tender.room_unread" style={{ fontSize: 10.5, fontWeight: 700, padding: "1px 7px", borderRadius: 999, background: "var(--tenant-accent, #378ADD)", color: "#fff", whiteSpace: "nowrap" }}>
      {n} new in Room
    </span>
  );
}

/** The tender number and issuer a row adds beyond its title (a derived title already says both). */
const extra = (title: string, parts: (string | null | undefined)[]) => parts.filter((p): p is string => !!p && !title.includes(p)).join(" · ");

/** The words of the filter chips ("Estimating", "Closing in 14 days", ...). */
export function filterChips(f: TenderFilter, stages: OpportunityStageDef[], accounts: { id: string; name: string }[]): string[] {
  const chips: string[] = [];
  if (f.stage) chips.push(stages.find((s) => s.value === f.stage)?.label ?? f.stage);
  if (f.closing) chips.push(`Closing in ${f.closing} days`);
  if (f.client) chips.push(accounts.find((a) => a.id === f.client)?.name ?? "One client");
  if (f.outcome) chips.push(f.outcome === "won" ? "Won" : "Lost");
  if (f.month) chips.push(f.month);
  return chips;
}

/** The "Bids ending soon" list: open tenders whose bid ends within the window, soonest (and overdue) first. */
export function ClosingSoonList({ rows, nowIso, timezone }: { rows: TenderBoardRow[]; nowIso: string; timezone: string }) {
  if (rows.length === 0) return <div className={css.empty} data-guide="tender.closing_soon">No bid ends in the next {TENDER_CLOSING_SOON_DAYS} days.</div>;
  return (
    <div className={css.soonList} data-guide="tender.closing_soon">
      {rows.map((r) => {
        const more = extra(r.title, [r.tender.tender_no, r.tender.issuer_name ?? r.account_name]);
        return (
          <div key={r.id} className={css.soonRow}>
            <Link href={ROUTES.pipelineDetail(r.id)} className={css.soonTitle}>{r.title}</Link>
            <div className={css.soonMeta}>
              <ClosingChip closingAt={r.tender.closing_at} nowIso={nowIso} timezone={timezone} size="sm" />
              {more && <span>{more}</span>}
              <RoomBadge n={r.tender.room_unread} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

/**
 * The Tenders tab: a "Bids ending soon" list (open tenders closing within 14 days, overdue ones first) above the same board as
 * Deals, drawn with the tender stages. Cards carry the tender number and a bid end date chip. The board, its drag-to-move and
 * its close dialog are the Deals board's own; only the stage list and the card extra differ.
 */
export default function TendersPanel({ rows, stages, pending, members, accounts, todayKey, currentUserId, nowIso, timezone }: {
  rows: TenderBoardRow[];
  stages: OpportunityStageDef[];
  /** Migration 0220 has not been applied to this database. */
  pending: boolean;
  members: Member[];
  accounts: { id: string; name: string }[];
  todayKey: string;
  currentUserId: string;
  nowIso: string;
  timezone: string;
}) {
  const rich = useRichUi();
  const [soonOpen, setSoonOpen] = useState(false);
  const params = useSearchParams();
  const byId = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows]);
  const soon = useMemo(() => closingSoon(rows, new Date(nowIso), timezone), [rows, nowIso, timezone]);
  // Filters written by the dashboard's tender blocks (?stage= ?closing= ?client= ?outcome= ?month=); none in the address, nothing changes.
  const stageValues = useMemo(() => stages.map((s) => s.value), [stages]);
  const filter = useMemo(() => parseTenderFilter((k) => params?.get(k) ?? null, stageValues), [params, stageValues]);
  const filtered = useMemo(() => (tenderFilterActive(filter) ? applyTenderFilter(rows, filter, new Date(nowIso), timezone) : rows), [rows, filter, nowIso, timezone]);
  const boardStages = useMemo(() => {
    if (filter.outcome) return stages.filter((s) => s.is_closed && s.outcome === filter.outcome);
    if (filter.stage) return stages.filter((s) => s.value === filter.stage);
    return stages;
  }, [stages, filter]);
  const chips = filterChips(filter, stages, accounts);
  // Red when any bid ends within two days or is already past, as the bid end chip does.
  const urgent = soon.some((r) => closingState(r.tender.closing_at, new Date(nowIso), timezone).tone === "red");

  if (pending) {
    return (
      <Card padding={18}>
        <div role="alert" style={{ fontSize: 13, color: "var(--amberink)" }} data-guide="tender.pending">
          Tender deals need a database update (migration 0220). Ask your administrator to apply it, then reload this page.
        </div>
      </Card>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>

      {chips.length > 0 && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }} data-guide="tender.filter">
          <span style={{ fontSize: 12, color: c.hint }}>Showing</span>
          {chips.map((label) => (
            <span key={label} style={{ fontSize: 12, fontWeight: 700, padding: "3px 10px", borderRadius: 999, background: c.accentbg, color: c.ink }}>{label}</span>
          ))}
          <span style={{ fontSize: 12, color: c.hint }}>{filtered.length} {filtered.length === 1 ? "tender" : "tenders"}</span>
          <Link href={TENDERS_TAB} style={{ fontSize: 12.5, fontWeight: 600, color: "var(--tip-accent, var(--accent))", textDecoration: "none", minHeight: 44, display: "inline-flex", alignItems: "center" }}>Show all tenders</Link>
        </div>
      )}

      <PipelineBoard
        key={chips.join("|")}
        rows={filtered} stages={boardStages} members={members} accounts={accounts} todayKey={todayKey} currentUserId={currentUserId} closeLabel="Bid ends" accountLabel="Every client" showClosedInitially={!!filter.outcome}
        toolbarExtra={
          <button type="button" className={css.soonBtn} data-none={soon.length === 0 || undefined} disabled={rich && soon.length === 0} onClick={() => setSoonOpen(true)} data-guide="tender.closing_soon.open" aria-haspopup="dialog">
            {soon.length === 0 && !rich ? `No bid ends in the next ${TENDER_CLOSING_SOON_DAYS} days` : "Bids ending soon"}
            {soon.length > 0 && <span className={css.soonCount} data-urgent={urgent || undefined}>{soon.length}</span>}
          </button>
        }
        searchText={(r) => byId.get(r.id)?.tender.tender_no ?? ""}
        deadlineOf={(r) => { const t = byId.get(r.id)?.tender; return t && tenderIsLive(r, t) ? t.closing_at : null; }}
        cardExtra={(r) => {
          const t = byId.get(r.id)?.tender;
          if (!t) return null;
          const live = tenderIsLive(r, t);
          return (
            <>
              <ClosingChip closingAt={t.closing_at} nowIso={nowIso} timezone={timezone} size="sm" closed={!live} />
              {t.tender_no && !r.title.includes(t.tender_no) && <span style={{ fontFamily: "ui-monospace, Consolas, monospace", fontSize: 11, color: c.hint, fontWeight: 600 }}>{t.tender_no}</span>}
              <RoomBadge n={t.room_unread} />
            </>
          );
        }}
      />
      {soonOpen && (
        <SidePanel
          title="Bids ending soon"
          subtitle={<span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>{soon.length} within {TENDER_CLOSING_SOON_DAYS} days<InfoTip label="Bids ending soon">{TENDER_TIPS.closingSoon}</InfoTip></span>}
          onClose={() => setSoonOpen(false)}
          label="Bids ending soon"
        >
          <ClosingSoonList rows={soon} nowIso={nowIso} timezone={timezone} />
        </SidePanel>
      )}
    </div>
  );
}
