"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import ChartRenderer from "@/components/charts/ChartRenderer";
import { useCurrency } from "@/lib/tenant-context";
import { normalizeReport, type ReportPayload } from "@/lib/reportView";
import type { Explore } from "@/lib/talk/explore";
import TalkAnswer from "./TalkAnswer";
import s from "./talk.module.css";

// Talk to data as a conversation: each question keeps its answer above the next, the composer stays at the bottom, and a follow-up
// carries the previous answer as context (the server recompiles and revalidates every time). A question the semantic layer cannot
// carry in full shows the single chart, or the several charts of a whole-business question.

type Payload = ReportPayload & { explore?: Explore };
type Turn = { id: number; question: string } & (
  | { state: "asking" }
  | { state: "full"; payload: Payload; explore: Explore }
  | { state: "chart"; payload: Payload }
  | { state: "many"; reports: Payload[] }
  | { state: "note"; tone: "ask" | "declined" | "error"; text: string }
);
type Saved = { id: string; title: string; question: string };

/** A chart with nothing in it is left out of a several-chart answer. */
export function hasSomething(r: ReportPayload): boolean {
  const n = normalizeReport(r);
  if (n.chartType === "stat") return !!n.statValue;
  if (n.chartType === "bar" || n.chartType === "line") return (n.series ?? []).some((p) => p.value !== 0);
  return (n.tableRows ?? []).length > 0;
}

export default function TalkThread({ canSave, starters }: { canSave: boolean; starters: string[] }) {
  const cur = useCurrency();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [text, setText] = useState("");
  const [saved, setSaved] = useState<Saved[]>([]);
  const nextId = useRef(1);
  const lastRef = useRef<HTMLDivElement>(null);
  const busy = turns.some((t) => t.state === "asking");

  const loadSaved = useCallback(async () => {
    try {
      const res = await fetch("/api/reports");
      const j = await res.json().catch(() => ({}));
      setSaved(Array.isArray(j.reports) ? j.reports : []);
    } catch { /* the list is a convenience */ }
  }, []);
  useEffect(() => { void loadSaved(); }, [loadSaved]);

  // The newest question comes to the top of the view when it is asked and again when its answer arrives.
  const lastKey = turns.length ? `${turns[turns.length - 1].id}-${turns[turns.length - 1].state}` : "";
  useEffect(() => {
    if (!lastKey) return;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    lastRef.current?.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "start" });
  }, [lastKey]);

  const settle = (id: number, turn: Turn) => setTurns((all) => all.map((t) => (t.id === id ? turn : t)));

  async function ask(raw: string) {
    const question = raw.trim();
    if (!question || busy) return;
    const last = turns[turns.length - 1];
    // An answer to the assistant's own question travels with that question, so it reads as one request.
    const sent = (last && last.state === "note" && last.tone === "ask" ? `${last.question}. ${question}` : question).slice(0, 500);
    const previous = [...turns].reverse().find((t) => t.state === "full" || t.state === "chart");
    const context = previous && (previous.state === "full" || previous.state === "chart")
      ? { question: previous.payload.question, object: previous.payload.object, compiled_query: previous.payload.compiled_query }
      : undefined;
    const id = nextId.current++;
    setTurns((all) => [...all, { id, question, state: "asking" }]);
    setText("");
    try {
      const res = await fetch("/api/reports/ask", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question: sent, context, explore: true }) });
      const j = await res.json().catch(() => ({}));
      if (j.status === "needs_clarification") settle(id, { id, question: sent, state: "note", tone: "ask", text: j.clarifying_question });
      else if (j.status === "declined") settle(id, { id, question, state: "note", tone: "declined", text: j.reason });
      else if (j.status === "insights") {
        const reports = (Array.isArray(j.reports) ? (j.reports as Payload[]) : []).filter(hasSomething);
        settle(id, reports.length ? { id, question, state: "many", reports } : { id, question, state: "note", tone: "declined", text: "There is not enough data to chart that yet. Ask about one thing, for example your tenders." });
      }
      else if (!res.ok) settle(id, { id, question, state: "note", tone: "error", text: j.error ?? "Could not answer that. Try again." });
      else if (j.explore) settle(id, { id, question, state: "full", payload: j as Payload, explore: j.explore as Explore });
      else settle(id, { id, question, state: "chart", payload: j as Payload });
    } catch {
      settle(id, { id, question, state: "note", tone: "error", text: "Could not reach the server." });
    }
  }

  async function openSaved(r: Saved) {
    const id = nextId.current++;
    setTurns((all) => [...all, { id, question: r.title, state: "asking" }]);
    try {
      const res = await fetch(`/api/reports/${r.id}`);
      const j = await res.json().catch(() => ({}));
      settle(id, res.ok ? { id, question: r.title, state: "chart", payload: j as Payload } : { id, question: r.title, state: "note", tone: "error", text: j.error ?? "Could not open this report." });
    } catch {
      settle(id, { id, question: r.title, state: "note", tone: "error", text: "Could not reach the server." });
    }
  }

  async function removeSaved(id: string) {
    await fetch(`/api/reports/${id}`, { method: "DELETE" }).catch(() => {});
    void loadSaved();
  }

  return (
    <div className={s.thread} data-guide="talk.thread">
      {turns.length === 0 && (
        <div className={s.welcome}>
          <h2>Ask about your data</h2>
          <p>Then press any chart to go deeper.</p>
          <div className={s.chips}>{starters.map((q) => <button key={q} type="button" className={s.chip} onClick={() => void ask(q)}>{q}</button>)}</div>
        </div>
      )}

      {turns.map((t, i) => (
        <div key={t.id} ref={i === turns.length - 1 ? lastRef : undefined} className={s.turn}>
          <div className={s.question}>{t.question}</div>
          {t.state === "asking" && <div className={s.card} role="status"><span className={s.working}>Reading your data…</span></div>}
          {t.state === "note" && <div className={s.note} data-tone={t.tone} role={t.tone === "error" ? "alert" : "status"}>{t.text}</div>}
          {t.state === "full" && (
            <div className={s.card}>
              <TalkAnswer explore={t.explore} question={t.question} interpretation={t.payload.interpretation ?? ""} cur={cur} onAsk={(q) => void ask(q)} busy={busy} />
              {canSave && <SaveButton payload={t.payload} onSaved={loadSaved} />}
            </div>
          )}
          {t.state === "chart" && (
            <div className={s.card}>
              <ChartRenderer report={normalizeReport(t.payload)} />
              {canSave && t.payload.compiled_query !== undefined && <SaveButton payload={t.payload} onSaved={loadSaved} />}
            </div>
          )}
          {t.state === "many" && (
            <div className={s.stack}>
              <div className={s.many}>
                {t.reports.map((r, k) => (
                  <div key={k} className={s.card}>
                    <ChartRenderer report={normalizeReport(r)} />
                    {canSave && <SaveButton payload={r} onSaved={loadSaved} />}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      ))}

      {saved.length > 0 && (
        <details className={s.how}>
          <summary>Saved reports ({saved.length})</summary>
          <ul className={s.saved}>
            {saved.map((r) => (
              <li key={r.id}>
                <button type="button" onClick={() => void openSaved(r)} disabled={busy}>{r.title}</button>
                {canSave && <button type="button" className={s.clear} onClick={() => void removeSaved(r.id)} aria-label={`Remove saved report ${r.title}`}>Remove</button>}
              </li>
            ))}
          </ul>
        </details>
      )}

      <div className={s.dock}>
        {turns.length > 0 && <button type="button" className={s.clear} onClick={() => setTurns([])} disabled={busy} data-guide="talk.new">New conversation</button>}
        <form className={s.ask} onSubmit={(e) => { e.preventDefault(); void ask(text); }}>
          <input value={text} onChange={(e) => setText(e.target.value)} maxLength={500} placeholder={turns.length ? "Ask a follow-up, or something new" : "Ask a question in plain words"} aria-label="Your question" data-guide="talk.question" />
          <button type="submit" disabled={busy || !text.trim()} data-guide="talk.ask">{busy ? "Working…" : "Ask"}</button>
        </form>
      </div>
    </div>
  );
}

function SaveButton({ payload, onSaved }: { payload: Payload; onSaved: () => void }) {
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState("");
  async function save() {
    setState("saving"); setError("");
    try {
      const res = await fetch("/api/reports", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ object: payload.object, question: payload.question, chart_type: payload.chart_type, compiled_query: payload.compiled_query, title: payload.title, interpretation: payload.interpretation }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { setError(j.error ?? "Could not save"); setState("idle"); return; }
      setState("saved"); onSaved();
    } catch { setError("Could not reach the server"); setState("idle"); }
  }
  return (
    <div className={s.save}>
      <button type="button" className={s.chip} onClick={() => void save()} disabled={state !== "idle"}>{state === "saved" ? "Saved" : state === "saving" ? "Saving…" : "Save this report"}</button>
      {error && <span role="alert">{error}</span>}
    </div>
  );
}
