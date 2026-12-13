"use client";

import { useState } from "react";
import Link from "next/link";
import { ROUTES } from "@/lib/constants";
import SidePanel from "@/components/ui/SidePanel";
import InfoTip from "@/components/ui/InfoTip";
import { daysBetween } from "@/lib/sales/opportunity";
import type { DueFollowUp } from "@/lib/tender/callsServer";
import css from "./PipelineBoard.module.css";

// "Follow-ups due" on the Deals board (0278): the next steps logged on deal calls that are overdue, due today or in the next 7
// days. A toolbar button with the count (mine by default) opens the list in a side panel, the same pattern as "Bids ending soon".

const fmtDay = (s: string) => new Date(`${s}T00:00:00`).toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short" });

function DueChip({ due, todayKey }: { due: string; todayKey: string }) {
  const late = due < todayKey;
  const today = due === todayKey;
  const days = late ? daysBetween(due, todayKey) : 0;
  return (
    <span style={{ fontSize: 11.5, fontWeight: 650, padding: "1px 8px", borderRadius: 999, color: late || today ? "var(--redink)" : "var(--amberink)", background: late || today ? "var(--redbg)" : "var(--amberbg)" }}>
      {late ? `${days} day${days === 1 ? "" : "s"} late` : today ? "Today" : fmtDay(due)}
    </span>
  );
}

export function FollowUpsList({ rows, todayKey }: { rows: DueFollowUp[]; todayKey: string }) {
  if (rows.length === 0) return <div className={css.empty} data-guide="deal.follow_ups">Nothing due in the next 7 days.</div>;
  return (
    <div className={css.soonList} data-guide="deal.follow_ups">
      {rows.map((r) => (
        <div key={r.call_id} className={css.soonRow}>
          <Link href={ROUTES.pipelineDetail(r.opportunity_id)} className={css.soonTitle}>{r.next_step}</Link>
          <div className={css.soonMeta}>
            <DueChip due={r.due} todayKey={todayKey} />
            <span>{[r.ref, r.title, r.account_name].filter(Boolean).join(" · ")}</span>
          </div>
        </div>
      ))}
    </div>
  );
}

export default function FollowUpsDue({ rows, todayKey, currentUserId, initialOpen = false }: {
  rows: DueFollowUp[];
  todayKey: string;
  currentUserId: string;
  /** Lets a server render (and its test) show the open panel. */
  initialOpen?: boolean;
}) {
  const [open, setOpen] = useState(initialOpen);
  const [mine, setMine] = useState(true);
  const own = rows.filter((r) => r.owner_id === currentUserId || r.logged_by === currentUserId);
  const shown = mine ? own : rows;
  const late = own.some((r) => r.due <= todayKey);
  return (
    <>
      <button type="button" className={css.soonBtn} data-none={own.length === 0 ? "true" : undefined} data-guide="deal.follow_ups.open" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        Follow-ups due
        {own.length > 0 && <span className={css.soonCount} data-urgent={late ? "true" : undefined}>{own.length}</span>}
      </button>
      {open && (
        <SidePanel
          title="Follow-ups due" label="Follow-ups due" onClose={() => setOpen(false)}
          subtitle={<InfoTip label="Follow-ups due">Next steps from logged calls: overdue, today and the next 7 days. Tick one done on the deal&apos;s Activity tab.</InfoTip>}
          actions={
            <span role="group" aria-label="Whose follow-ups" style={{ display: "inline-flex", border: "1px solid var(--line)", borderRadius: 8, overflow: "hidden" }}>
              {([["Mine", true], ["Everyone", false]] as const).map(([label, v]) => (
                <button key={label} type="button" aria-pressed={mine === v} onClick={() => setMine(v)} data-guide={`deal.follow_ups.${v ? "mine" : "everyone"}`}
                  style={{ all: "unset", cursor: "pointer", minHeight: 44, padding: "0 12px", fontSize: 12.5, fontWeight: 650, background: mine === v ? "var(--ink)" : "transparent", color: mine === v ? "var(--panel)" : "var(--muted)" }}>
                  {label}
                </button>
              ))}
            </span>
          }
        >
          <FollowUpsList rows={shown} todayKey={todayKey} />
        </SidePanel>
      )}
    </>
  );
}
