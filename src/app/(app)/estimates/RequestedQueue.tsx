"use client";

import { useState } from "react";
import Link from "next/link";
import { ROUTES } from "@/lib/constants";
import Card from "@/components/ui/Card";
import type { OpenEstimationRequest } from "@/lib/sales/estimationServer";

// The "Requested" queue above the Estimates list (0278): deals sent to estimation and not back yet. Mine by default; a row opens
// the deal, where the estimator presses "Estimate ready".

const fmtDay = (s: string) => new Date(`${s}T00:00:00`).toLocaleDateString("en-GB", { day: "2-digit", month: "short" });

export default function RequestedQueue({ rows, currentUserId, todayKey }: { rows: OpenEstimationRequest[]; currentUserId: string; todayKey: string }) {
  const mineCount = rows.filter((r) => r.assignee_id === currentUserId).length;
  const [mine, setMine] = useState(mineCount > 0);
  if (rows.length === 0) return null;
  const shown = mine ? rows.filter((r) => r.assignee_id === currentUserId) : rows;
  return (
    <Card
      title={`Requested (${rows.length})`}
      info="Deals sales sent to estimation that are not back yet. Open the deal and press Estimate ready when it is done."
      padding={0}
      action={
        <span role="group" aria-label="Whose requests" style={{ display: "inline-flex", border: "1px solid var(--line)", borderRadius: 8, overflow: "hidden" }}>
          {([["Mine", true], ["All", false]] as const).map(([label, v]) => (
            <button key={label} type="button" aria-pressed={mine === v} onClick={() => setMine(v)} data-guide={`estimates.requested.${v ? "mine" : "all"}`}
              style={{ all: "unset", cursor: "pointer", minHeight: 44, padding: "0 12px", fontSize: 12.5, fontWeight: 650, background: mine === v ? "var(--ink)" : "transparent", color: mine === v ? "var(--panel)" : "var(--muted)" }}>
              {label}{v ? ` (${mineCount})` : ""}
            </button>
          ))}
        </span>
      }
    >
      <div data-guide="estimates.requested" style={{ display: "grid" }}>
        {shown.length === 0 && <div style={{ padding: "12px 14px", fontSize: 13, color: "var(--muted)" }}>Nothing requested from you.</div>}
        {shown.map((r) => {
          const late = !!r.due && r.due < todayKey;
          return (
            <Link key={r.opportunity_id} href={ROUTES.pipelineDetail(r.opportunity_id)} title={r.note ?? undefined}
              style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "4px 12px", padding: "10px 14px", minHeight: 44, borderTop: "1px solid var(--line)", textDecoration: "none", color: "var(--ink)" }}>
              <span style={{ fontWeight: 650, fontSize: 13.5, flex: "1 1 220px", minWidth: 0 }}>{[r.ref, r.title].filter(Boolean).join(" · ")}</span>
              <span style={{ fontSize: 12.5, color: "var(--muted)", flex: "1 1 140px" }}>{r.account_name ?? "—"}</span>
              <span style={{ fontSize: 12.5, color: "var(--muted)", flex: "0 1 140px" }}>{r.assignee_name ?? "—"}</span>
              {r.due
                ? <span style={{ fontSize: 11.5, fontWeight: 650, padding: "1px 8px", borderRadius: 999, color: late ? "var(--redink)" : "var(--amberink)", background: late ? "var(--redbg)" : "var(--amberbg)" }}>{late ? "Was due" : "Due"} {fmtDay(r.due)}</span>
                : <span style={{ fontSize: 12, color: "var(--hint)" }}>No due date</span>}
              {r.requested_by_name && <span style={{ fontSize: 12, color: "var(--hint)" }}>from {r.requested_by_name}</span>}
            </Link>
          );
        })}
      </div>
    </Card>
  );
}
