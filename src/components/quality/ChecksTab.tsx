"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import Button from "@/components/ui/Button";
import EmptyState from "@/components/ui/EmptyState";
import StatusPill from "@/components/ui/StatusPill";
import TopAlert from "@/components/ui/TopAlert";
import { ROUTES } from "@/lib/constants";
import { checkPill, RFI_LABEL, RFI_TONE, STAGE_LABEL } from "@/lib/quality/words";
import { CHECK_OUTCOMES, QUALITY_STAGES, type CheckOutcome, type CheckStatus, type QualityStage, type RfiStatus } from "@/lib/quality/types";
import { OUTCOME_LABEL } from "@/lib/quality/words";
import { day, useLoad } from "./shared";
import css from "./Quality.module.css";

type Row = { id: string; ref: string | null; template_name: string; status: CheckStatus; outcome: CheckOutcome | null; rfi_status: RfiStatus; check_date: string; project_label: string | null; pieces: string[]; piece_count: number };

export default function ChecksTab({ onNewCheck, canEdit }: { onNewCheck: () => void; canEdit: boolean }) {
  const params = useSearchParams();
  const [filter, setFilter] = useState({ stage: "", outcome: "", project: "", q: params.get("q") ?? "" });
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");
  useEffect(() => {
    const t = setTimeout(() => {
      const p = new URLSearchParams(Object.entries(filter).filter(([, v]) => v));
      p.set("page", String(page));
      setQuery(p.toString());
    }, 250);
    return () => clearTimeout(t);
  }, [filter, page]);
  const { data, error } = useLoad<{ checks: Row[]; total: number; per: number }>(query ? `/api/quality/checks?${query}` : null);
  const set = (patch: Partial<typeof filter>) => { setFilter({ ...filter, ...patch }); setPage(1); };
  const filtered = Object.values(filter).some(Boolean);
  const pages = data ? Math.max(1, Math.ceil(data.total / data.per)) : 1;

  return (
    <div className={css.stack}>
      <TopAlert message={error} />
      <div className={css.filters}>
        <select className="bpm-input" aria-label="Stage" value={filter.stage} onChange={(e) => set({ stage: e.target.value })} data-guide="quality.checks.stage">
          <option value="">All stages</option>
          {QUALITY_STAGES.map((s: QualityStage) => <option key={s} value={s}>{STAGE_LABEL[s]}</option>)}
        </select>
        <select className="bpm-input" aria-label="Result" value={filter.outcome} onChange={(e) => set({ outcome: e.target.value })} data-guide="quality.checks.result">
          <option value="">All results</option>
          {CHECK_OUTCOMES.map((o) => <option key={o} value={o}>{OUTCOME_LABEL[o]}</option>)}
        </select>
        <input className="bpm-input" aria-label="Project" placeholder="Project" value={filter.project} onChange={(e) => set({ project: e.target.value })} data-guide="quality.checks.project" />
        <input className="bpm-input" aria-label="Search" placeholder="Search ref or piece" value={filter.q} onChange={(e) => set({ q: e.target.value })} data-guide="quality.checks.search" />
      </div>
      <div className={css.card}>
        {!data ? <div className={css.muted}>Loading…</div> : data.checks.length === 0 ? (
          <EmptyState title={filtered ? "Nothing matches." : "No quality checks yet."} action={!filtered && canEdit ? <Button variant="primary" onClick={onNewCheck}>New check</Button> : undefined} />
        ) : (
          <table className={css.table}>
            <thead><tr><th>Ref</th><th>Template</th><th>Pieces</th><th>Project</th><th>Date</th><th>Result</th><th>RFI</th></tr></thead>
            <tbody>
              {data.checks.map((c) => {
                const pill = checkPill(c.status, c.outcome);
                return (
                  <tr key={c.id}>
                    <td><Link className={css.open} href={ROUTES.qualityCheck(c.id)} data-guide="quality.checks.open">{c.ref ?? "Check"}</Link></td>
                    <td data-label="Template">{c.template_name}</td>
                    <td data-label="Pieces">{c.pieces.join(", ") || "—"}{c.piece_count > 2 ? ` +${c.piece_count - 2}` : ""}</td>
                    <td data-label="Project">{c.project_label ?? "—"}</td>
                    <td data-label="Date">{day(c.check_date)}</td>
                    <td data-label="Result"><StatusPill label={pill.label} tone={pill.tone} /></td>
                    <td data-label="RFI">{c.rfi_status === "none" ? "—" : <StatusPill label={RFI_LABEL[c.rfi_status]} tone={RFI_TONE[c.rfi_status]} />}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      {pages > 1 && (
        <div className={css.row}>
          <Button disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
          <span className={css.muted}>{page} / {pages}</span>
          <Button disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</Button>
        </div>
      )}
    </div>
  );
}
