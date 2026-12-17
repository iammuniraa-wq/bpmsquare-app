"use client";
// Shared by the screens of package M (Data, Object, Runs, Totals): the explanations behind the "i",
// and the loading / error states. The calls and the shared words are in ui/api.ts and ui/words.ts (package L).
import { useCallback, useEffect, useRef, useState } from "react";
import type { ProblemCode, ValueListView } from "../contract";
import { errorText } from "./api";
import { Button } from "../host/ui";
import s from "./data.module.css";

export const messageOf = errorText;

// ---- loading ---------------------------------------------------------------------------------------------------------------------------

export type Loaded<T> = { data: T | null; error: string | null; loading: boolean; retry: () => void; set: (v: T) => void };

/** Runs `load` on mount and whenever `key` changes; a late answer to an older call is dropped. */
export function useLoad<T>(load: () => Promise<T>, key: string): Loaded<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const turn = useRef(0);
  const fn = useRef(load);
  fn.current = load;
  const [again, setAgain] = useState(0);
  useEffect(() => {
    const mine = ++turn.current;
    setLoading(true);
    setError(null);
    fn.current().then(
      (v) => { if (mine === turn.current) { setData(v); setLoading(false); } },
      (e: unknown) => { if (mine === turn.current) { setError(messageOf(e)); setLoading(false); } },
    );
    return () => { turn.current++; };
  }, [key, again]);
  const retry = useCallback(() => setAgain((n) => n + 1), []);
  return { data, error, loading, retry, set: setData };
}

export function Skeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className={s.skeleton} role="status" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => <span key={i} className={s.skelRow} />)}
    </div>
  );
}

export function ErrorBox({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className={`${s.note} ${s.noteBad}`} role="alert">
      <span>{message}</span>
      {onRetry ? <span className={s.noteActs}><Button size="sm" onClick={onRetry}>Try again</Button></span> : null}
    </div>
  );
}

/** Loading, error with retry, or the content. */
export function Loadable<T>({ state, rows, children }: { state: Loaded<T>; rows?: number; children: (data: T) => React.ReactNode }) {
  if (state.data) return <>{children(state.data)}</>;
  if (state.error) return <ErrorBox message={state.error} onRetry={state.retry} />;
  return <Skeleton rows={rows} />;
}

// ---- saved indicator -------------------------------------------------------------------------------------------------------------------

export type SaveState = { status: "idle" | "saving" | "saved" | "error"; message: string | null };

/** Saving happens at once per change: `run` does the call and the small "Saved" appears for a moment. */
export function useSaver(): { state: SaveState; run: (job: () => Promise<void>) => Promise<boolean> } {
  const [state, setState] = useState<SaveState>({ status: "idle", message: null });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef(0);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const run = useCallback(async (job: () => Promise<void>) => {
    if (timer.current) clearTimeout(timer.current);
    pending.current++;
    setState({ status: "saving", message: null });
    try {
      await job();
      pending.current--;
      if (pending.current === 0) {
        setState({ status: "saved", message: null });
        timer.current = setTimeout(() => setState({ status: "idle", message: null }), 2200);
      }
      return true;
    } catch (e) {
      pending.current--;
      setState({ status: "error", message: messageOf(e) });
      return false;
    }
  }, []);
  return { state, run };
}

export function SavedMark({ state }: { state: SaveState }) {
  if (state.status === "error") return <span className={s.saveBad} role="alert">{state.message ?? "Not saved"}</span>;
  if (state.status === "saving") return <span className={s.saveMute} role="status">Saving</span>;
  if (state.status === "saved") return <span className={s.saveOk} role="status">Saved</span>;
  return null;
}

// ---- words -----------------------------------------------------------------------------------------------------------------------------

/** Short word for a problem code, used as a small tag before the message the engine wrote. */
export const PROBLEM_WORD: Record<ProblemCode, string> = {
  no_value: "No new value", missing: "Missing", too_long: "Too long", bad_number: "Not a number", bad_date: "Not a date", no_ref: "Not in the copy",
  duplicate: "Number used twice", no_company: "No company", load_failed: "New system refused it",
};

// ---- explanations behind the "i" (two sentences at most, 160 characters) ---------------------------------------------------------------

export const TIPS = {
  data: "Everything the old system has, by kind. Switch off what you do not want to move.",
  fields: "We fill this in for a standard system. Your own extra fields are added here.",
  fixed: "Every record gets this same value, whatever the old system says.",
  values: "A code the old system uses may not exist in the new one. Choose what it becomes.",
  records: "Each record is one line of the old system. Open one to see what we will send.",
  runs: "Every test run loads the copy into the test system. The final load happens once.",
  totals: "Read from both systems after the last run. Every line must match before you can sign off.",
  fromRows: "This system gives no separate total. The old amount is the sum of the records read.",
  upload: "Use our template, or any file whose first row holds the column names.",
  byHand: "The new system cannot give this total back. Compare it there yourself, then tick it.",
} as const;

// ---- small shared pieces ---------------------------------------------------------------------------------------------------------------

export function Meter({ done, total, label }: { done: number; total: number; label: string }) {
  const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
  return (
    <div className={s.meter} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
      <i style={{ width: `${pct}%` }} />
    </div>
  );
}

export const undecidedCount = (lists: ValueListView[]): number => lists.reduce((n, v) => n + v.rows.filter((r) => r.new_value === null).length, 0);
