"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import type { PlanBoard, PlanEntry, PlanItem, Suggestion } from "@/lib/productionPlan/types";
import { createCore, createItemActions } from "./planActions";
import { LiveBox, type Host } from "./planHost";
import { createProposals } from "./planProposals";
import type { OpenPiece, PlanActions, PlanStore, PlanUi } from "./planStore";
import { at } from "./planStore";
import { applyUi, initialUi, urlFor } from "./planUi";
import { Voice, type Msg } from "./planVoice";

// The state of the Production plan screen: the board, what the person has open, the suggestions, the message and the way back. The writes are in
// planActions.ts and planProposals.ts; this hook wires them to React and mirrors view, board, week and project in the address.

const group = <T,>(list: readonly T[], key: (x: T) => string): Map<string, T[]> => {
  const m = new Map<string, T[]>();
  for (const x of list) { const k = key(x), a = m.get(k); if (a) a.push(x); else m.set(k, [x]); }
  return m;
};

export function usePlanState(initial: PlanBoard, projectProp: string | null) {
  const params = useSearchParams();
  const [data, setData] = useState(initial);
  const [ui, setUiState] = useState<PlanUi>(() => initialUi(initial, params, projectProp));
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [opened, setOpened] = useState<OpenPiece | null>(null);
  const [busyN, setBusyN] = useState(0);
  const [msg, setMsg] = useState<Msg | null>(null);

  const itemById = useMemo(() => new Map<string, PlanItem>(data.items.map((i) => [i.id, i])), [data.items]);
  const mouldById = useMemo(() => new Map(data.moulds.map((m) => [m.id, m])), [data.moulds]);
  const entryById = useMemo(() => new Map<string, PlanEntry>(data.entries.map((e) => [e.id, e])), [data.entries]);
  const entriesAt = useMemo(() => group(data.entries, (e) => at(e.mould_id, e.plan_date)), [data.entries]);
  const suggestionsAt = useMemo(() => group(suggestions, (s) => at(s.mould_id, s.plan_date)), [suggestions]);

  const [box] = useState(() => new LiveBox({ data, ui, suggestions, projectProp, maps: { itemById, mouldById, entryById, suggestionsAt } }));
  useEffect(() => { box.set({ data, ui, suggestions, projectProp, maps: { itemById, mouldById, entryById, suggestionsAt } }); });
  const getLive = box.get;

  const [voice] = useState(() => new Voice(setMsg));
  useEffect(() => () => voice.dispose(), [voice]);
  const { say, ask, fail, undoable, dismiss, undoLast } = voice;

  const setUi = useCallback((patch: Partial<PlanUi>) => setUiState((prev) => applyUi(prev, patch, getLive().data)), [getLive]);
  const busy = useCallback((d: 1 | -1) => setBusyN((n) => Math.max(0, n + d)), []);

  const [parts] = useState(() => {
    const host: Host = { live: getLive, setData, setSuggestions, setUi, setOpened, busy, say, ask, fail, undoable };
    const core = createCore(host);
    return { core, items: createItemActions(host, core), plan: createProposals(host, core), host };
  });

  const act = useMemo<PlanActions>(() => {
    const { core, items, plan, host } = parts;
    return {
      say, fail, refresh: async (day) => { await core.refresh(day); }, open: setOpened,
      place: (pick, mouldId, day) => core.placeMany(pick, mouldId, day, 1),
      takeOff: core.takeOff, markCast: core.markCast,
      suggest: (s, message) => {
        if (!s.length) { say(message); return; }
        setSuggestions((prev) => [...prev.filter((x) => !s.some((n) => n.key === x.key)), ...s]);
        const keys = s.map((x) => x.key);
        say(message, [{ label: "Accept all", run: () => void core.accept(keys) }, host.undoable(() => core.drop(keys))]);
      },
      accept: core.accept, drop: core.drop, propose: plan.propose, fillLines: plan.fillLines, mouldDown: plan.mouldDown, mouldUp: plan.mouldUp,
      saveItem: items.saveItem, readDrawing: items.readDrawing, saveNeed: items.saveNeed, saveSettings: items.saveSettings, release: plan.release, takeBack: plan.takeBack,
    };
  }, [parts, say, fail]);

  // A question is about the week, board and project on the screen: it goes when they change.
  useEffect(() => { voice.dropQuestion(); }, [voice, ui.view, ui.board, ui.week, ui.projectId]);

  // Several planners work on one plan: what another one changed comes in by itself, while this window is looked at.
  useEffect(() => {
    let on = false;
    const look = async () => {
      if (on || document.hidden) return;
      on = true;
      try { if (await parts.core.sync()) voice.changed("Someone changed the plan. You see the latest."); } finally { on = false; }
    };
    const every = setInterval(() => void look(), 20_000), back = () => void look();
    document.addEventListener("visibilitychange", back);
    return () => { clearInterval(every); document.removeEventListener("visibilitychange", back); };
  }, [parts, voice]);

  const visible = useCallback(
    (i: PlanItem | undefined) => !i || ((ui.projectId === null || i.project_id === ui.projectId) && (ui.thickness === null || i.shape.thickness_mm === ui.thickness)),
    [ui.projectId, ui.thickness],
  );

  const weekKey = data.weeks[ui.week]?.[0] ?? "";
  useEffect(() => {
    const next = urlFor({ view: ui.view, board: ui.board, week: ui.week, projectId: ui.projectId }, data.weeks, data.today, window.location.search);
    if (next !== window.location.search) window.history.replaceState(null, "", `${window.location.pathname}${next}${window.location.hash}`);
    // data.weeks changes identity on every reload; its first day in view is what the address holds
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ui.view, ui.board, ui.week, ui.projectId, weekKey]);

  const store = useMemo<PlanStore>(() => ({
    data, ui, setUi, suggestions, itemById, mouldById, entryById, entriesAt, suggestionsAt, visible, opened, busy: busyN > 0, act,
  }), [data, ui, setUi, suggestions, itemById, mouldById, entryById, entriesAt, suggestionsAt, visible, opened, busyN, act]);

  return { store, msg, dismiss, undoLast, placeMany: parts.core.placeMany };
}
