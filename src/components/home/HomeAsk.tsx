"use client";

import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import ChartRenderer from "@/components/charts/ChartRenderer";
import InfoTip from "@/components/ui/InfoTip";
import { normalizeReport, type ReportPayload } from "@/lib/reportView";
import { HOME_TIPS } from "@/lib/home/tips";
import { homeHref, projectInText } from "@/lib/home/dts";
import s from "./home.module.css";

// The home's Ask block: Talk to data (/api/reports/ask), nothing new behind it. Answers come from the BPMSquare copy of D365 and the workspace's own
// records, never a live ERP call. "Ask about this" on a block only pre-fills the question; the person presses Ask.

type Known = { id: string; ref: string | null; erpId: string | null };
type Phase = "idle" | "asking" | "clarify" | "ready" | "insights" | "declined" | "error";

type Ctx = { question: string; setQuestion: (q: string) => void; prefill: (q: string) => void; inputRef: React.RefObject<HTMLInputElement | null> };
const AskCtx = createContext<Ctx | null>(null);

export function AskProvider({ children }: { children: ReactNode }) {
  const [question, setQuestion] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);
  const prefill = useCallback((q: string) => {
    setQuestion(q);
    const el = inputRef.current;
    if (el) { el.scrollIntoView({ block: "center", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); el.focus(); }
  }, []);
  const value = useMemo(() => ({ question, setQuestion, prefill, inputRef }), [question, prefill]);
  return <AskCtx.Provider value={value}>{children}</AskCtx.Provider>;
}

const SparkIcon = () => (<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true"><path d="M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z" /></svg>);

/** "Ask about this" on a block: puts a ready question in the Ask bar. */
export function AskAbout({ question, guide }: { question: string; guide: string }) {
  const ctx = useContext(AskCtx);
  if (!ctx) return null;
  return <button type="button" className={s.ask} data-guide={guide} onClick={() => ctx.prefill(question)}><SparkIcon />Ask about this</button>;
}

export function AskBar({ projects, projectId, suggestions, asOfLabel }: { projects: Known[]; projectId: string | null; suggestions: string[]; asOfLabel: string | null }) {
  const ctx = useContext(AskCtx);
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>("idle");
  const [payload, setPayload] = useState<ReportPayload | null>(null);
  const [reports, setReports] = useState<ReportPayload[]>([]);
  const [summary, setSummary] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [asked, setAsked] = useState("");
  if (!ctx) return null;
  const { question, setQuestion, inputRef } = ctx;

  async function run(q: string) {
    const text = q.trim();
    if (!text) return;
    setPhase("asking"); setMessage(null); setAsked(text);
    try {
      const context = phase === "ready" && payload ? { question: payload.question, object: payload.object, compiled_query: payload.compiled_query } : undefined;
      const res = await fetch("/api/reports/ask", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question: text, context }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok && !data?.status) throw new Error(data?.error || `Request failed (${res.status})`);
      if (data.status === "needs_clarification") { setMessage(String(data.clarifying_question ?? "Say a little more about what you mean.")); setPhase("clarify"); return; }
      if (data.status === "declined") { setMessage(String(data.reason ?? "That cannot be answered from the data available.")); setPhase("declined"); return; }
      if (data.status === "insights") { setReports(Array.isArray(data.reports) ? data.reports : []); setSummary(typeof data.summary === "string" ? data.summary : null); setPhase("insights"); return; }
      setPayload(data as ReportPayload); setPhase("ready");
    } catch (e) { setMessage((e as Error).message); setPhase("error"); }
  }

  // The project an answer is about, when its question, title or rows name one of this workspace's projects. Nothing is guessed.
  const answered = phase === "ready" && payload ? payload : reports[0] ?? null;
  const rowsText = answered ? JSON.stringify((answered.data ?? []).slice(0, 5)) + JSON.stringify(answered.groups ?? "") : "";
  const aboutId = phase === "ready" || phase === "insights" ? projectInText(`${asked} ${answered?.title ?? ""} ${rowsText}`, projects) : null;
  const aboutRef = aboutId ? projects.find((p) => p.id === aboutId)?.ref ?? projects.find((p) => p.id === aboutId)?.erpId : null;
  const canFilter = !!aboutId && aboutId !== projectId;

  return (
    <div data-guide="home.ask">
      <form className={s.askRow} onSubmit={(e) => { e.preventDefault(); void run(question); }}>
        <span aria-hidden="true" style={{ color: "var(--accent)", display: "inline-flex" }}><SparkIcon /></span>
        <label htmlFor="home-ask">Ask your data</label>
        <InfoTip label="Ask your data">{HOME_TIPS.ask}</InfoTip>
        <input ref={inputRef} id="home-ask" className={s.input} type="text" maxLength={500} value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="Ask about drawings, orders, projects" data-guide="home.ask.input" />
        <button type="submit" className={s.btn} disabled={phase === "asking" || !question.trim()} data-guide="home.ask.submit">{phase === "asking" ? "Asking…" : "Ask"}</button>
      </form>
      <div className={s.chips}>
        {suggestions.map((q) => <button key={q} type="button" className={s.chipQ} data-guide="home.ask.suggestion" onClick={() => { setQuestion(q); void run(q); }}>{q}</button>)}
      </div>

      <div aria-live="polite">
        {(phase === "clarify" || phase === "declined" || phase === "error") && message && (
          <div className={s.answer}><p className={s.msg} role={phase === "error" ? "alert" : undefined}>{message}</p></div>
        )}
        {phase === "ready" && payload && (
          <div className={s.answer} data-guide="home.ask.answer">
            <ChartRenderer report={normalizeReport(payload)} />
            <AnswerFoot canFilter={canFilter} aboutRef={aboutRef ?? null} onFilter={() => aboutId && router.push(homeHref(aboutId))} asOfLabel={asOfLabel} />
          </div>
        )}
        {phase === "insights" && (
          <div className={s.answer} data-guide="home.ask.answer">
            {summary && <p className={s.msg}>{summary}</p>}
            {reports.map((r, i) => <ChartRenderer key={i} report={normalizeReport(r)} />)}
            <AnswerFoot canFilter={canFilter} aboutRef={aboutRef ?? null} onFilter={() => aboutId && router.push(homeHref(aboutId))} asOfLabel={asOfLabel} />
          </div>
        )}
      </div>
    </div>
  );
}

function AnswerFoot({ canFilter, aboutRef, onFilter, asOfLabel }: { canFilter: boolean; aboutRef: string | null; onFilter: () => void; asOfLabel: string | null }) {
  return (
    <div className={s.answerFoot}>
      {canFilter && <button type="button" className={s.btnGhost} data-guide="home.ask.filter" onClick={onFilter}>Filter dashboard to {aboutRef}</button>}
      <span>{asOfLabel ? `From the D365 copy · ${asOfLabel}` : "From the BPMSquare copy, not live from D365"}</span>
    </div>
  );
}
