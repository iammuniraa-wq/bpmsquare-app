"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import InfoTip from "@/components/ui/InfoTip";
import { localAsk, suggestIdeas } from "@/lib/productionPlan/ask";
import { ASK_TIPS } from "@/lib/productionPlan/askTips";
import type { AskAction, AskAnswer, PlanItem } from "@/lib/productionPlan/types";
import { api } from "./planApi";
import { usePlan, type SayAction } from "./planStore";
import { plural } from "./planUi";
import css from "./AskDrawer.module.css";

const LABEL: Record<AskAction["kind"], string | null> = { open: "Show it", filter: "Show it", find: "Show it", todo: "Show them", place: "Place it", plan: "Plan them", fill_lines: "Fill the lines", mould_down: "Take it out of use", answer: null };
const EDITS = new Set<AskAction["kind"]>(["plan", "fill_lines", "mould_down", "place"]);
type Told = { text: string; bad?: boolean; action?: SayAction };

/** The contents of the Ask drawer: one line to ask or say what changed, three questions that fit the board, and the answer with its one button. */
export default function AskDrawer() {
  const { data, ui, setUi, suggestions, itemById, act } = usePlan();
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [told, setTold] = useState<Told | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const open = ui.drawer === "ask";
  useEffect(() => { if (open && window.innerWidth > 860) field.current?.focus(); }, [open]);
  const seq = useRef(0);
  const id = useId();
  const ideas = useMemo(() => suggestIdeas({ board: data, suggestions }, ui), [data, suggestions, ui]);

  const show = useCallback((a: AskAction) => {
    const item = (itemId: string): PlanItem | undefined => itemById.get(itemId);
    switch (a.kind) {
      case "open": setUi({ view: a.view, ...(a.board ? { board: a.board } : {}), drawer: null }); break;
      case "filter": setUi({ ...(a.project_id !== undefined ? { projectId: a.project_id } : {}), ...(a.thickness_mm !== undefined ? { thickness: a.thickness_mm } : {}), drawer: null }); break;
      case "plan": setUi({ view: "need", ...(a.project_id ? { projectId: a.project_id } : {}), ...(a.building != null ? { building: a.building } : {}), ...(a.side ? { side: a.side } : {}), drawer: null }); break;
      case "find": {
        const it = item(a.element_item_id);
        if (!it) break;
        const placed = data.entries.find((e) => e.element_item_id === it.id);
        const week = placed ? data.weeks.findIndex((w) => w.includes(placed.plan_date)) : -1;
        setUi({ view: "plan", board: it.board, find: it.sku, drawer: null, ...(week >= 0 ? { week, day: placed!.plan_date } : {}) });
        act.open({ itemId: it.id, entryId: placed?.id ?? null });
        break;
      }
      case "todo": setUi({ view: "plan", board: a.board, find: "", drawer: "todo", ...(a.project_id ? { projectId: a.project_id } : {}) }); break;
      default: break;
    }
  }, [act, data.entries, data.weeks, itemById, setUi]);

  const run = useCallback((a: AskAction) => {
    if (a.kind === "plan") {
      const scope = { projectId: a.project_id ?? null, building: a.building ?? null, side: a.side ?? null, thickness: a.thickness_mm ?? null };
      setUi({ castingDays: a.casting_days ?? ui.castingDays, view: "plan", board: "precast", drawer: null, ...(a.project_id ? { projectId: a.project_id } : {}), ...(a.building != null ? { building: a.building } : {}), ...(a.side ? { side: a.side } : {}) });
      const item = data.items.find((i) => i.project_id === (a.project_id ?? i.project_id) && (a.side ? i.side === a.side : true));
      if (a.need_by && a.side && item) void act.saveNeed({ project_id: item.project_id, building: a.building ?? item.building ?? "", side: a.side, need_by: a.need_by });
      window.setTimeout(() => act.propose(scope), 80);
    } else if (a.kind === "fill_lines") {
      const day = a.day ?? ui.day;
      setUi({ view: "plan", board: "hollow_core", day, drawer: null });
      act.fillLines(day);
    } else if (a.kind === "mould_down") {
      setUi({ drawer: null });
      void act.mouldDown(a.mould_id, a.from, a.to ?? null);
    } else if (a.kind === "place") {
      const first = a.places[0], it = itemById.get(a.element_item_id);
      if (!first || !it) return;
      const week = data.weeks.findIndex((w) => w.includes(first.day));
      setUi({ view: "plan", board: it.board, day: first.day, drawer: null, ...(week >= 0 ? { week } : {}) });
      if (a.places.length === 1) { void act.place(a.entry_id ? { kind: "entry", entryId: a.entry_id } : { kind: "item", itemId: it.id }, first.mould_id, first.day); return; }
      act.suggest(a.places.map((p) => ({ key: `ask-${crypto.randomUUID()}`, element_item_id: it.id, mould_id: p.mould_id, plan_date: p.day, group: "ask", group_label: "You asked for", why: "The places the assistant found for this piece." })), `${plural(a.places.length, "place")} suggested for ${it.sku}.`);
    } else show(a);
  }, [act, data.items, data.weeks, itemById, setUi, show, ui.castingDays, ui.day]);

  const tell = useCallback((ans: AskAnswer) => {
    const kind = ans.action.kind, a = ans.action;
    let action: SayAction | undefined;
    if (kind !== "answer") {
      if (EDITS.has(kind) && !data.canEdit) { if (kind === "plan") action = { label: "Show it", run: () => show(a) }; }
      else action = { label: a.kind === "place" ? (a.entry_id ? "Move it" : a.places.length > 1 ? "Show places" : "Place it") : LABEL[kind] ?? "Show it", run: () => run(a) };
    }
    setTold({ text: ans.say, action });
  }, [data.canEdit, run, show]);

  const ask = useCallback(async (text: string) => {
    const question = text.trim().slice(0, 500);
    if (!question || busy) return;
    const mine = ++seq.current;
    const local = localAsk(question, { board: data, day: ui.day, suggestions });
    if (local) { tell(local); return; }
    if (!data.aiReady) { setTold({ text: "The assistant is not set up for this workspace. You can still ask things like Which pieces are not planned yet? or Free moulds this week?" }); return; }
    setBusy(true); setTold(null);
    const r = await api<AskAnswer>("POST", "/ask", { question, week: data.weeks[ui.week]?.[0] ?? data.weekStart });
    if (mine !== seq.current) return;
    setBusy(false);
    if (!r.ok) { setTold({ text: r.error, bad: true }); return; }
    tell(r.data);
  }, [busy, data, suggestions, tell, ui.day, ui.week]);

  const submit = (e: React.FormEvent) => { e.preventDefault(); void ask(q); };

  return (
    <div className={css.wrap}>
      <form className={css.bar} onSubmit={submit} data-guide="plan.ask.form">
        <svg className={css.spark} viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2l2.4 6.6L21 11l-6.6 2.4L12 20l-2.4-6.6L3 11l6.6-2.4z" /></svg>
        <label htmlFor={`${id}-q`} className={css.sr}>Ask or tell the planner</label>
        <input
          ref={field} id={`${id}-q`} className={css.input} value={q} maxLength={500} autoComplete="off" placeholder="Ask, or say what changed" data-guide="plan.ask.input"
          onChange={(e) => setQ(e.target.value)}
        />
        <InfoTip label="Ask" placement="above">{ASK_TIPS.ask}</InfoTip>
        <button type="submit" className={css.send} disabled={busy || !q.trim()} data-guide="plan.ask.send">{busy ? "Thinking" : "Send"}</button>
      </form>
      <div role="status" aria-live="polite" className={told ? `${css.told} ${told.bad ? css.bad : ""}` : css.sr} data-guide="plan.ask.answer">
        {busy ? "Thinking" : told && <>
          <p>{told.text}</p>
          {told.action && <button type="button" className={css.send} data-guide="plan.ask.do" onClick={() => { const go = told.action!.run; setTold(null); setQ(""); go(); }}>{told.action.label}</button>}
        </>}
      </div>
      <div className={css.ideas}>
        {ideas.map((t) => (
          <button key={t} type="button" className={css.idea} disabled={busy} data-guide="plan.ask.idea" onClick={() => { setQ(t); void ask(t); }}>{t}</button>
        ))}
      </div>
    </div>
  );
}
