"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import FileDrop from "@/components/ui/FileDrop";
import InfoTip from "@/components/ui/InfoTip";
import { ASK_TIPS } from "@/lib/productionPlan/askTips";
import { LIST_EXAMPLE_CSV, LIST_LIMITS, type ListRow } from "@/lib/productionPlan/importList";
import { planFromList } from "@/lib/productionPlan/importSuggest";
import { usePlan } from "./planStore";
import { dayShort, plural } from "./planUi";
import css from "./ExcelImport.module.css";

type Read = { rows: ListRow[]; matched: number; unmatched: number; columns: Record<string, string | null> };
const SHOWN = 8;
const root = (el: HTMLElement): HTMLElement => {
  let top = el;
  while (top.parentElement && getComputedStyle(top.parentElement).getPropertyValue("--pp-bg").trim()) top = top.parentElement;
  return top;
};

/** The dialog behind "Use my Excel list": read the file, show which rows matched, and turn them into suggested places. Nothing is stored here. */
export default function ExcelImport({ onClose }: { onClose: () => void }) {
  const { data, ui, suggestions, itemById, setUi, act } = usePlan();
  const [host, setHost] = useState<HTMLElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [read, setRead] = useState<Read | null>(null);
  const [all, setAll] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const sentinel = useCallback((el: HTMLElement | null) => { if (el) setHost(root(el)); }, []);

  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    box.current?.focus();
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    document.addEventListener("keydown", key, true);
    return () => { document.removeEventListener("keydown", key, true); back?.focus?.(); };
  }, [host, onClose]);

  const send = async (files: File[]) => {
    const file = files[0];
    if (!file || busy) return;
    setBusy(true); setError(null); setRead(null); setAll(false);
    const body = new FormData();
    body.append("file", file);
    try {
      const r = await fetch("/api/production-plan/import", { method: "POST", body });
      const j = (await r.json().catch(() => null)) as (Read & { error?: unknown }) | null;
      if (!r.ok || !j) setError(typeof j?.error === "string" ? j.error : "The list could not be read. Try again.");
      else setRead(j);
    } catch {
      setError("The connection failed. Try again.");
    }
    setBusy(false);
  };

  const sorted = useMemo(() => (read ? [...read.rows].sort((a, b) => Number(!!a.item_id) - Number(!!b.item_id) || a.row - b.row) : []), [read]);
  const shown = all ? sorted : sorted.slice(0, SHOWN);

  const suggest = () => {
    if (!read) return;
    const b = { moulds: data.moulds, entries: data.entries, today: data.today, settings: data.settings, weeks: data.weeks };
    const plan = planFromList(read.rows.filter((r) => r.item_id), itemById, b, ui.castingDays, suggestions);
    if (plan.suggestions.length) {
      act.suggest(plan.suggestions, plan.message);
      const first = plan.suggestions.reduce((d, s) => (s.plan_date < d ? s.plan_date : d), plan.suggestions[0].plan_date);
      const week = data.weeks.findIndex((w) => w.includes(first));
      const hc = plan.suggestions.every((s) => itemById.get(s.element_item_id)?.board === "hollow_core");
      setUi({ view: "plan", drawer: null, board: hc ? "hollow_core" : "precast", ...(week >= 0 ? { week } : {}) });
    } else act.say(plan.message);
    onClose();
  };

  const example = () => {
    const url = URL.createObjectURL(new Blob([LIST_EXAMPLE_CSV], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url; a.download = "production-list-example.csv";
    document.body.append(a); a.click(); a.remove();
    URL.revokeObjectURL(url);
  };

  const dialog = (
    <div className={css.shade} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={box} className={css.box} role="dialog" aria-modal="true" aria-labelledby="plan-excel-title" tabIndex={-1} data-guide="plan.excel.dialog">
        <div className={css.top}>
          <h2 id="plan-excel-title">Use my Excel list <InfoTip label="Excel list" placement="below">{ASK_TIPS.excel}</InfoTip></h2>
          <button type="button" className={css.close} aria-label="Close" data-guide="plan.excel.close" onClick={onClose}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>

        {!read && (
          <>
            <FileDrop
              onFiles={(f) => void send(f)} accept=".xlsx,.csv" maxBytes={LIST_LIMITS.maxBytes} formats={["Excel", "CSV"]} title="Drop your list here" ariaLabel="Choose the Excel or CSV list"
              disabled={busy} guide="plan.excel.drop"
            />
            {busy && <p className={css.state} role="status">Reading the list</p>}
            {error && <p className={css.error} role="alert">{error}</p>}
            <div className={css.links}>
              <button type="button" className={css.link} data-guide="plan.excel.example" onClick={example}>Download an example file</button>
              <InfoTip label="Columns" placement="above">{ASK_TIPS.columns}</InfoTip>
            </div>
          </>
        )}

        {read && (
          <>
            <p className={css.sum} role="status">
              <b>{plural(read.matched, "row")} matched</b>{read.unmatched > 0 && <span className={css.bad}>{plural(read.unmatched, "row")} to check</span>}
            </p>
            <ul className={css.list} data-guide="plan.excel.rows">
              {shown.map((r) => (
                <li key={r.row} className={`${css.row} ${r.item_id ? "" : css.problem}`}>
                  <span className={css.code}>{r.sku || "No code"}</span>
                  <span className={css.meta}>{r.qty > 0 ? `${r.qty} pc` : "no qty"}{r.mould ? `, ${r.mould}` : ""}{r.date ? `, ${dayShort(r.date)}` : ""}</span>
                  <span className={css.why}>{r.note ?? "Matched"}</span>
                </li>
              ))}
            </ul>
            {sorted.length > SHOWN && (
              <button type="button" className={css.link} aria-expanded={all} data-guide="plan.excel.all" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${sorted.length}`}</button>
            )}
            <div className={css.foot}>
              <button type="button" className={css.secondary} data-guide="plan.excel.again" onClick={() => { setRead(null); setError(null); }}>Choose another file</button>
              <button type="button" className={css.primary} disabled={read.matched === 0 || !data.canEdit} data-guide="plan.excel.suggest" onClick={suggest}>Suggest places</button>
            </div>
            {!data.canEdit && <p className={css.error}>You can view the plan but not change it.</p>}
          </>
        )}
      </div>
    </div>
  );

  return (
    <>
      <span ref={sentinel} hidden />
      {host && createPortal(dialog, host)}
    </>
  );
}
