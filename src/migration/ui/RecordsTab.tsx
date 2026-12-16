"use client";
// Records of one object: search, filter by state, pages of 50, and an opened record shows before and after side by side.
import { useEffect, useState } from "react";
import type { ObjectId, RecordState, RecordView, Scalar } from "../contract";
import { InfoTip, Input } from "../host/ui";
import { api, type RecordsPage, type TabProps } from "./api";
import { ErrorBox, PROBLEM_WORD, Skeleton, TIPS, useLoad } from "./dataKit";
import { pill, RECORD_STATE } from "./words";
import s from "./data.module.css";

export type RecordsTabProps = TabProps & { object: ObjectId };
export const PAGE_SIZE = 50;

export type Filter = "" | Extract<RecordState, "waiting" | "failed" | "loaded">;
export const FILTERS: { id: Filter; label: string }[] = [
  { id: "", label: "All" }, { id: "waiting", label: "Waiting" }, { id: "failed", label: "Not loaded" }, { id: "loaded", label: "Loaded" },
];

const show = (v: Scalar): string => (v === null || v === "" ? "–" : String(v));
export const isChanged = (r: { old: Scalar; new: Scalar }): boolean => show(r.old) !== show(r.new);

export function ProblemText({ r }: { r: RecordView }) {
  if (r.problems.length === 0) return null;
  const first = r.problems[0];
  return (
    <span className={s.problem}>
      {first.message}
      {r.problems.length > 1 ? <span className={s.muted}> +{r.problems.length - 1} more</span> : null}
    </span>
  );
}

export function BeforeAfter({ r, onValues }: { r: RecordView; onValues: () => void }) {
  return (
    <div>
      {r.problems.length > 0 ? (
        <ul style={{ margin: "0 0 10px", paddingInlineStart: 18 }}>
          {r.problems.map((p, i) => (
            <li key={i} className={s.problem}><span className={s.tag}>{PROBLEM_WORD[p.code]}</span>{p.message}</li>
          ))}
        </ul>
      ) : null}
      {r.problems.some((p) => p.code === "no_value") ? (
        <div style={{ marginBottom: 10 }}><button type="button" className={s.link} onClick={onValues}>Choose a new value</button></div>
      ) : null}
      <table className={s.ba}>
        <thead><tr><th>Field</th><th>Old system</th><th>New system</th></tr></thead>
        <tbody>
          {r.rows.map((x) => (
            <tr key={x.label}>
              <td>{x.label}</td>
              <td>{show(x.old)}</td>
              <td>{isChanged(x) ? <span className={s.changed}>{show(x.new)}<span className={s.sr}> (changed)</span></span> : show(x.new)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {r.new_key ? (
        <div className={`${s.small} ${s.muted}`} style={{ marginTop: 8 }}>
          New number <span className={s.mono}>{r.new_key}</span>{r.new_company ? <> in company <span className={s.mono}>{r.new_company}</span></> : null}
        </div>
      ) : null}
    </div>
  );
}

export function RecordsTable({ rows, openId, onOpen, onValues }: { rows: RecordView[]; openId: string | null; onOpen: (id: string) => void; onValues: () => void }) {
  return (
    <div className={s.tableWrap}>
      <table className={`${s.table} ${s.cards}`}>
        <thead><tr><th>Record</th><th>Name</th><th>Company</th><th>State</th><th>Problem</th></tr></thead>
        <tbody>
          {rows.map((r) => {
            const st = RECORD_STATE[r.state];
            const isOpen = openId === r.id;
            return (
              <RowPair key={r.id}>
                <tr className={s.rowClick} data-record={r.id} onClick={() => onOpen(r.id)}>
                  <td data-first="">
                    <button type="button" className={`${s.nameBtn} ${s.mono}`} aria-expanded={isOpen} onClick={(e) => { e.stopPropagation(); onOpen(r.id); }}>{r.key}</button>
                  </td>
                  <td data-l="Name">{r.title || "–"}</td>
                  <td data-l="Company"><span className={s.mono}>{r.old_company}</span></td>
                  <td>{pill(st.label, st.tone)}</td>
                  <td data-l="Problem" data-wide=""><ProblemText r={r} /></td>
                </tr>
                {isOpen ? <tr className={s.sub}><td colSpan={5}><BeforeAfter r={r} onValues={onValues} /></td></tr> : null}
              </RowPair>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function RowPair({ children }: { children: React.ReactNode }) { return <>{children}</>; }

export function RecordsView({ filter, setFilter, text, setText, page, data, loading, error, retry, hasPrev, onPrev, onNext, openId, onOpen, onValues, empty }: {
  filter: Filter; setFilter: (f: Filter) => void; text: string; setText: (t: string) => void; page: number; data: RecordsPage | null; loading: boolean;
  error: string | null; retry: () => void; hasPrev: boolean; onPrev: () => void; onNext: () => void; openId: string | null; onOpen: (id: string) => void; onValues: () => void; empty: string;
}) {
  return (
    <div className={s.card}>
      <div className={s.cardHead}><h3>Records</h3><InfoTip label="Records">{TIPS.records}</InfoTip></div>
      <div className={s.toolbar}>
        <div className={s.grow}>
          <Input type="search" aria-label="Search records" placeholder="Search by number or name" value={text} onChange={(e) => setText(e.target.value)} />
        </div>
        <div className={s.seg} role="group" aria-label="Show">
          {FILTERS.map((f) => <button key={f.id || "all"} type="button" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>{f.label}</button>)}
        </div>
      </div>
      {error ? <div style={{ padding: "0 16px 14px" }}><ErrorBox message={error} onRetry={retry} /></div> : null}
      {!error && !data && loading ? <Skeleton rows={6} /> : null}
      {data && data.rows.length === 0 ? <div className={s.empty}><b>{empty}</b></div> : null}
      {data && data.rows.length > 0 ? <RecordsTable rows={data.rows} openId={openId} onOpen={onOpen} onValues={onValues} /> : null}
      {data && (hasPrev || data.next) ? (
        <div className={s.pager}>
          <button type="button" className="bpm-btn bpm-btn-secondary bpm-btn-sm" disabled={!hasPrev || loading} onClick={onPrev}>Previous</button>
          <span className={`${s.small} ${s.muted}`} role="status">Page {page + 1}</span>
          <button type="button" className="bpm-btn bpm-btn-secondary bpm-btn-sm" disabled={!data.next || loading} onClick={onNext}>Next</button>
        </div>
      ) : null}
    </div>
  );
}

export default function RecordsTab({ id, object, act }: RecordsTabProps) {
  const [filter, setFilter] = useState<Filter>("");
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const [openId, setOpenId] = useState<string | null>(null);
  const page = cursors.length - 1;
  const after = cursors[page];

  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), 300);
    return () => clearTimeout(t);
  }, [text]);
  useEffect(() => { setCursors([null]); setOpenId(null); }, [filter, q, object]);

  const state = useLoad(() => api.records(id, object, { state: filter, after, q }), `${id}|${object}|${filter}|${q}|${after ?? ""}`);
  const empty = filter || q ? "No records match." : "No records read yet.";

  return (
    <RecordsView
      filter={filter} setFilter={setFilter} text={text} setText={setText} page={page}
      data={state.data} loading={state.loading} error={state.error} retry={state.retry}
      hasPrev={page > 0} onPrev={() => setCursors((c) => c.slice(0, -1))}
      onNext={() => { if (state.data?.next) setCursors((c) => [...c, state.data?.next ?? null]); }}
      openId={openId} onOpen={(rid) => setOpenId((cur) => (cur === rid ? null : rid))}
      onValues={() => act(`object:${object}:values`)} empty={empty}
    />
  );
}
