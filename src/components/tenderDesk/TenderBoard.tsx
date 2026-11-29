import Link from "next/link";
import InfoTip from "@/components/ui/InfoTip";
import { formatMoney, formatMoneyCompact, type CurrencyDef } from "@/lib/currency";
import { tenderDesk as td } from "@/lib/theme";
import { tenderLinks } from "@/lib/tenderDesk/links";
import type { TenderDeskBoard } from "@/lib/tenderDesk/types";
import s from "./TenderBoard.module.css";

// The tender pipeline at the top of the Rich dashboard: one saturated card per stage, open and decided, then the latest tenders. It counts
// every tender, so a workspace whose tenders are all won or lost still sees them.

export const TENDER_BOARD_TIP = "Every tender by stage, including won and lost, with its value. Press a stage or a tender to open it.";

const laneFill = (stage: string): string => (td.lane as Record<string, string>)[stage] ?? td.lane.other;
const laneHref = (l: TenderDeskBoard["lanes"][number]): string =>
  l.outcome === "won" || l.outcome === "lost" ? tenderLinks.outcome(l.outcome) : l.outcome === "dropped" ? tenderLinks.tab : tenderLinks.stage(l.stage);

export default function TenderBoard({ board, cur }: { board: TenderDeskBoard; cur: CurrencyDef }) {
  return (
    <section className={s.board} aria-labelledby="tender-board-h" data-guide="tender.dash.board">
      <div className={s.head}>
        <h2 id="tender-board-h" className={s.title}>Tender pipeline</h2>
        <InfoTip label="Tender pipeline">{TENDER_BOARD_TIP}</InfoTip>
        <Link href={tenderLinks.tab} className={s.all} data-guide="tender.dash.board.all">All {board.total} {board.total === 1 ? "tender" : "tenders"} →</Link>
      </div>
      <ul className={s.lanes}>
        {board.lanes.map((l) => (
          <li key={l.stage}>
            <Link
              href={laneHref(l)} className={s.lane} data-empty={l.count === 0 || undefined} data-guide="tender.dash.board.stage"
              style={{ background: laneFill(l.stage), color: td.tile.ink }}
              aria-label={`${l.label}: ${l.count} ${l.count === 1 ? "tender" : "tenders"}, ${formatMoney(l.value, cur)}`}
            >
              <span className={s.laneName}>{l.label}</span>
              <span className={s.laneCount}>{l.count}</span>
              <span className={s.laneValue}>{formatMoneyCompact(l.value, cur, 1)}</span>
            </Link>
          </li>
        ))}
      </ul>
      <ul className={s.latest}>
        {board.latest.map((t) => (
          <li key={t.id}>
            <Link href={t.href} className={s.row} data-guide="tender.dash.board.tender">
              <span className={s.bar} aria-hidden="true" style={{ background: laneFill(t.stage) }} />
              <span className={s.main}>
                <span className={s.name}>{t.title}</span>
                <span className={s.meta}>{[t.ref, t.client].filter(Boolean).join(" · ")}</span>
              </span>
              <span className={s.pill} style={{ background: laneFill(t.stage), color: td.tile.ink }}>{t.stageLabel}</span>
              <span className={s.value}>{formatMoney(t.value, cur)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
