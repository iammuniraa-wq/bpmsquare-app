"use client";

import { useState } from "react";
import Link from "next/link";
import Button from "@/components/ui/Button";
import EmptyState from "@/components/ui/EmptyState";
import StatusPill from "@/components/ui/StatusPill";
import TopAlert from "@/components/ui/TopAlert";
import { ROUTES } from "@/lib/constants";
import { DISPOSITION_LABEL, NCR_LABEL, NCR_TONE } from "@/lib/quality/words";
import { NCR_STATUSES, type Disposition, type NcrStatus } from "@/lib/quality/types";
import { useLoad } from "./shared";
import css from "./Quality.module.css";

type Row = { id: string; ref: string | null; title: string; status: NcrStatus; against_dept: string | null; cause: string | null; disposition: Disposition | null; hold: boolean; waiting_on: string | null };

export default function NcrsTab({ canEdit, onRaise }: { canEdit: boolean; onRaise: () => void }) {
  const [f, setF] = useState({ status: "", against: "", cause: "" });
  const [page, setPage] = useState(1);
  const { data, error } = useLoad<{ ncrs: Row[]; total: number; per: number }>(`/api/quality/ncrs?${new URLSearchParams({ ...f, page: String(page) })}`);
  const settings = useLoad<{ settings: { departments: string[]; causes: string[] } }>("/api/quality/settings");
  const set = (patch: Partial<typeof f>) => { setF({ ...f, ...patch }); setPage(1); };
  const filtered = Object.values(f).some(Boolean);
  const pages = data ? Math.max(1, Math.ceil(data.total / data.per)) : 1;

  return (
    <div className={css.stack}>
      <TopAlert message={error} />
      <div className={css.filters}>
        <select className="bpm-input" aria-label="Status" value={f.status} onChange={(e) => set({ status: e.target.value })} data-guide="quality.ncrs.status">
          <option value="">All</option>
          {NCR_STATUSES.map((s) => <option key={s} value={s}>{NCR_LABEL[s]}</option>)}
        </select>
        <select className="bpm-input" aria-label="Raised against" value={f.against} onChange={(e) => set({ against: e.target.value })} data-guide="quality.ncrs.against">
          <option value="">Against: all</option>
          {(settings.data?.settings.departments ?? []).map((d) => <option key={d}>{d}</option>)}
        </select>
        <select className="bpm-input" aria-label="Cause" value={f.cause} onChange={(e) => set({ cause: e.target.value })} data-guide="quality.ncrs.cause">
          <option value="">Cause: all</option>
          {(settings.data?.settings.causes ?? []).map((d) => <option key={d}>{d}</option>)}
        </select>
      </div>
      <div className={css.card}>
        {!data ? <div className={css.muted}>Loading…</div> : data.ncrs.length === 0 ? (
          <EmptyState title={filtered ? "Nothing matches." : "No NCRs. A failed item offers Raise NCR."} action={!filtered && canEdit ? <Button onClick={onRaise}>Raise NCR</Button> : undefined} />
        ) : (
          <table className={css.table}>
            <thead><tr><th>Ref</th><th>Title</th><th>Against</th><th>Cause</th><th>Disposition</th><th>Status</th><th>Waiting on</th></tr></thead>
            <tbody>
              {data.ncrs.map((n) => (
                <tr key={n.id}>
                  <td><Link className={css.open} href={ROUTES.qualityNcr(n.id)} data-guide="quality.ncrs.open">{n.ref ?? "NCR"}</Link></td>
                  <td data-label="Title">{n.title}</td>
                  <td data-label="Against">{n.against_dept ?? "—"}</td>
                  <td data-label="Cause">{n.cause ?? "—"}</td>
                  <td data-label="Disposition">{n.disposition ? DISPOSITION_LABEL[n.disposition] : "—"}{n.hold && (n.status === "open" || n.status === "in_approval") ? <> <StatusPill label="Hold" tone="red" /></> : null}</td>
                  <td data-label="Status"><StatusPill label={NCR_LABEL[n.status]} tone={NCR_TONE[n.status]} /></td>
                  <td data-label="Waiting on">{n.waiting_on ?? "—"}</td>
                </tr>
              ))}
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
