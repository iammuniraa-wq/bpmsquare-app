"use client";

import { useMemo } from "react";
import { buildingsOf, currentBuilding, plannableDays } from "@/lib/productionPlan/planners";
import { usePlan } from "./planStore";
import { scopeItems } from "./planProposals";
import { plural } from "./planUi";

export type MainAction = { label: string; run: () => void; disabled: boolean };

/** What the one main button does on this view: the single next step. Null = the view has none. */
export function useMainAction(): MainAction | null {
  const { data, ui, suggestions, mouldById, act, setUi } = usePlan();
  return useMemo(() => {
    const here = suggestions.filter((s) => mouldById.get(s.mould_id)?.board === ui.board);
    if (ui.view === "plan") {
      if (here.length) { const keys = here.map((s) => s.key); return { label: `Accept ${here.length}`, run: () => void act.accept(keys), disabled: false }; }
      if (ui.board === "hollow_core") {
        const open = plannableDays(data.weeks.flat(), data.today, data.settings);
        const day = open.includes(ui.day) ? ui.day : open[0];
        return { label: "Fill free lines", run: () => act.fillLines(day), disabled: !day };
      }
      return { label: "Release week", run: () => void act.release(), disabled: false };
    }
    if (ui.view !== "need" && ui.view !== "group") return null;
    const b = currentBuilding(buildingsOf(data.items), ui);
    const scope = { projectId: b?.projectId ?? null, building: b ? b.building : null, side: ui.side };
    const n = scopeItems(data.items, ui, scope).filter((i) => i.remaining > 0 && !i.lock).length;
    if (ui.view === "need") return { label: n ? `Group ${plural(n, "drawing")}` : "Nothing left to plan", run: () => setUi({ view: "group" }), disabled: n === 0 };
    return { label: "Plan on moulds", run: () => act.propose(scope), disabled: n === 0 };
  }, [data, ui, suggestions, mouldById, act, setUi]);
}
