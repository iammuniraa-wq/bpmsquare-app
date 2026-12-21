"use client";

import { useMemo, useState, type ReactNode } from "react";
import { buildingsOf, currentBuilding } from "@/lib/productionPlan/planners";
import AskDrawer from "./AskDrawer";
import ColoursDrawer from "./ColoursDrawer";
import FiltersDrawer from "./FiltersDrawer";
import { useMainAction } from "./mainAction";
import NeedDrawer from "./NeedDrawer";
import PlantDrawer from "./PlantDrawer";
import { scopeItems } from "./planProposals";
import { usePlan, type DrawerId } from "./planStore";
import { dayName, weekLabel } from "./planUi";
import SuggestedDrawer from "./SuggestedDrawer";
import TodoDrawer from "./TodoDrawer";
import s from "./PlanScreen.module.css";

// The page with its closed edges. Right: what to plan with. Bottom: how to look and ask. A drawer lies over the page and goes away when the mouse
// returns to the page (the pointer controller does that), on Escape, on a drag and on a press on the page.

type Tab = { id: DrawerId; label: string; count?: number | string; hot?: boolean; side: "r" | "b" };

const CONTENT: Record<DrawerId, () => ReactNode> = {
  need: () => <NeedDrawer />, todo: () => <TodoDrawer />, suggested: () => <SuggestedDrawer />, plant: () => <PlantDrawer />,
  filters: () => <FiltersDrawer />, ask: () => <AskDrawer />, colours: () => <ColoursDrawer />,
};
const SPARK = <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2l2.4 6.6L21 11l-6.6 2.4L12 20l-2.4-6.6L3 11l6.6-2.4z" /></svg>;

export default function Edges({ peek, children }: { peek: boolean; children: ReactNode }) {
  const { data, ui, setUi, suggestions } = usePlan();
  const main = useMainAction();
  const hc = ui.view === "plan" && ui.board === "hollow_core";

  const counts = useMemo(() => {
    const b = currentBuilding(buildingsOf(data.items), ui);
    const side = scopeItems(data.items, ui, { projectId: b?.projectId ?? null, building: b ? b.building : null, side: ui.side }).filter((i) => !i.lock).reduce((n, i) => n + i.remaining, 0);
    const board = ui.view === "plan" ? ui.board : "precast";
    const todo = data.items.filter((i) => i.board === board && !i.lock && (!ui.projectId || i.project_id === ui.projectId) && (ui.thickness === null || i.shape.thickness_mm === ui.thickness)).reduce((n, i) => n + i.remaining, 0);
    return { side, todo };
  }, [data.items, ui]);

  const tabs = useMemo<Tab[]>(() => {
    const t: Tab[] = [];
    if (ui.view !== "plan") t.push({ id: "need", label: "Site need", count: counts.side || "", side: "r" });
    if (ui.view === "plan" || ui.view === "dashboard") t.push({ id: "todo", label: hc ? "Slabs to plan" : "Pieces to plan", count: counts.todo || "", side: "r" });
    if (suggestions.length && ui.view !== "need" && ui.view !== "group") t.push({ id: "suggested", label: "Suggested", count: suggestions.length, hot: true, side: "r" });
    t.push({ id: "plant", label: "Plant", side: "r" });
    if (ui.view === "plan" || ui.view === "dashboard") {
      const what = hc ? dayName(ui.day, data.today) : weekLabel(data, ui.week);
      const kept = ui.folded ? [ui.projectId && data.projects.find((p) => p.id === ui.projectId)?.name, ui.thickness && `${ui.thickness} mm`].filter(Boolean).map((x) => `, ${x}`).join("") : "";
      t.push({ id: "filters", label: "Filters", count: `${what}${kept}`, side: "b" });
    }
    t.push({ id: "ask", label: "Ask", side: "b" });
    if (ui.view !== "group") t.push({ id: "colours", label: "Colours", side: "b" });
    return t;
  }, [ui, data, counts, suggestions.length, hc]);

  const open = tabs.find((x) => x.id === ui.drawer)?.id ?? null;
  const [shown, setShown] = useState<DrawerId | null>(null);
  if (open && open !== shown) setShown(open);
  const side = tabs.find((x) => x.id === shown)?.side ?? "r";
  const toggle = (id: DrawerId) => setUi({ drawer: ui.drawer === id ? null : id });

  const button = (t: Tab, mobile = false) => (
    <button key={`${t.id}${mobile ? "m" : ""}`} type="button" aria-expanded={open === t.id} aria-haspopup="dialog" data-guide={`plan.dock.${t.id}`}
      className={`${t.hot ? s.hot : ""} ${mobile ? s.mo : ""}`} onClick={() => toggle(t.id)}>
      {t.id === "ask" && SPARK}{t.label}{t.count !== undefined && t.count !== "" && <em>{t.count}</em>}
    </button>
  );
  const right = tabs.filter((t) => t.side === "r"), bottom = tabs.filter((t) => t.side === "b");

  return (
    <div className={s.work}>
      <section className={s.page} data-plan-page>{children}</section>
      <nav className={`${s.dock} ${s.dockR}`} aria-label="Pieces and needs">{right.map((t) => button(t))}</nav>
      <nav className={`${s.dock} ${s.dockB}`} aria-label="Filters and help">
        {right.map((t) => button(t, true))}{bottom.map((t) => button(t))}
        {ui.folded && !peek && main && <button type="button" className={s.main} disabled={main.disabled} data-guide="plan.main.dock" onClick={main.run}>{main.label}</button>}
      </nav>
      <aside className={`${s.dw} ${side === "r" ? s.dwR : s.dwB} ${shown === "plant" ? s.dwWide : ""} ${open ? s.dwOn : ""}`} role="dialog" aria-label={tabs.find((x) => x.id === shown)?.label ?? "Panel"} data-guide="plan.drawer">
        {shown && CONTENT[shown]()}
      </aside>
    </div>
  );
}

