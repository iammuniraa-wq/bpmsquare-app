import { mouldLabel } from "@/lib/productionPlan/rules";
import { fillLines as planLines, groupItems, rehomeMould, suggestPrecast, type Board } from "@/lib/productionPlan/planners";
import type { ReleaseOutcome } from "@/lib/productionPlan/releaseServer";
import type { PlanBoard, PlanItem, PlanMould, Suggestion } from "@/lib/productionPlan/types";
import { api } from "./planApi";
import type { Host } from "./planHost";
import type { Core } from "./planActions";
import type { PlanActions, PlanUi } from "./planStore";
import { dayLong, dayShort, plural, weekLabel } from "./planUi";
import { weekOf } from "./planPlace";

// What the planner proposes: places shown as suggestions (nothing stored until a person accepts), a mould that goes down, and the release of a week.

type Scope = Parameters<PlanActions["propose"]>[0];

const unsized = (i: PlanItem) => !i.shape.width_mm || (i.board === "precast" ? !i.shape.height_mm : !i.shape.thickness_mm);
const noSizeNote = (items: readonly PlanItem[]) => {
  const n = items.filter((i) => !i.lock && i.remaining > 0 && unsized(i)).reduce((s, i) => s + i.remaining, 0);
  return n ? ` ${plural(n, "piece")} have no size yet and count as one casting each.` : "";
};

/** The precast items still to plan inside a scope, after the filters of the screen. */
export function scopeItems(items: readonly PlanItem[], ui: Pick<PlanUi, "projectId" | "thickness">, scope: Scope): PlanItem[] {
  const project = scope.projectId ?? ui.projectId, thickness = scope.thickness ?? ui.thickness;
  return items.filter((i) => i.board === "precast" && (!project || i.project_id === project) && (scope.building == null || (i.building ?? "") === scope.building)
    && (scope.side == null || i.side === scope.side) && (thickness === null || i.shape.thickness_mm === thickness));
}

const earliest = (s: readonly Suggestion[]) => s.reduce<string | null>((d, x) => (!d || x.plan_date < d ? x.plan_date : d), null);
const boardOf = (d: PlanBoard): Board => ({ moulds: d.moulds, entries: d.entries, today: d.today, settings: d.settings });

export function createProposals(host: Host, core: Core) {
  const { L, track, refresh } = core;

  const show = (s: Suggestion[], board: "precast" | "hollow_core", day?: string) => {
    host.setSuggestions((prev) => [...prev, ...s]);
    const first = day ?? earliest(s), i = first ? weekOf(L().data.weeks, first) : -1;
    host.setUi({ view: "plan", board, drawer: null, ...(i >= 0 ? { week: i } : {}), ...(day ? { day } : {}) });
  };
  const answers = (keys: string[], extra?: () => void) => [
    { label: "Accept all", run: () => void core.accept(keys) },
    host.undoable(() => { core.drop(keys); extra?.(); }),
  ];

  const propose: PlanActions["propose"] = (scope) => {
    const l = L(), items = scopeItems(l.data.items, l.ui, scope);
    const groups = groupItems(items, l.ui.castingDays);
    if (!groups.length) { host.say("Everything here is planned already, or waits for a drawing."); return; }
    const p = suggestPrecast(groups, boardOf(l.data), l.data.weeks.flat(), l.ui.castingDays, l.suggestions);
    if (!p.suggestions.length) { host.say(`No free mould was found for ${plural(p.unplaced, "piece")}. Allow more days or free a mould.${noSizeNote(items)}`); return; }
    show(p.suggestions, "precast");
    const keys = p.suggestions.map((s) => s.key);
    host.say(`I placed ${plural(keys.length, "piece")} on ${plural(p.moulds, "mould")}.${p.unplaced ? ` ${plural(p.unplaced, "piece")} found no free mould: allow more days.` : p.lastDay ? ` The last one is cast on ${dayLong(p.lastDay)}.` : ""}${noSizeNote(items)}`, answers(keys));
  };

  const fillLines: PlanActions["fillLines"] = (day) => {
    const l = L();
    const items = l.data.items.filter((i) => i.board === "hollow_core" && (!l.ui.projectId || i.project_id === l.ui.projectId) && (l.ui.thickness === null || i.shape.thickness_mm === l.ui.thickness));
    const p = planLines(items, boardOf(l.data), day, l.suggestions);
    if (day <= l.data.today) { host.say("That day has passed or is running. Pick a later day."); return; }
    if (!p.suggestions.length) { host.say(`No free line takes a slab on ${dayShort(day)}.${noSizeNote(items)}`); return; }
    show(p.suggestions, "hollow_core", day);
    const keys = p.suggestions.map((s) => s.key);
    host.say(`I filled ${plural(p.moulds, "line")} with ${plural(keys.length, "slab")}. Each line keeps one thickness and one strand pattern.${noSizeNote(items)}`, answers(keys));
  };

  const setDown = async (m: PlanMould, to: Pick<PlanMould, "down_from" | "down_to" | "down_note">): Promise<boolean> => {
    const old = { down_from: m.down_from, down_to: m.down_to, down_note: m.down_note };
    const apply = (v: typeof old) => host.setData((d) => ({ ...d, moulds: d.moulds.map((x) => (x.id === m.id ? { ...x, ...v } : x)) }));
    apply(to);
    const r = await track(() => api("PATCH", `/moulds/${m.id}`, to));
    if (!r.ok) { apply(old); host.fail(r.error); return false; }
    return true;
  };

  const mouldDown: PlanActions["mouldDown"] = async (mouldId, from, to) => {
    const l = L(), m = l.maps.mouldById.get(mouldId);
    if (!m) return;
    const name = mouldLabel(m);
    const p = rehomeMould(mouldId, from, to, l.data.items, { ...boardOf(l.data), entries: l.data.entries }, l.data.weeks.flat());
    if (!(await setDown(m, { down_from: from, down_to: to, down_note: m.down_note }))) return;
    void refresh();
    if (!p.suggestions.length && !p.unplaced) { host.say(`${name} is down from ${dayShort(from)}. Nothing was planned on it.`); return; }
    const keys = p.suggestions.map((s) => s.key);
    if (keys.length) show(p.suggestions, m.board);
    const tail = p.unplaced ? ` ${plural(p.unplaced, "piece")} found no place.` : "";
    const undo = host.undoable(async () => { core.drop(keys); await setDown(m, { down_from: m.down_from, down_to: m.down_to, down_note: m.down_note }); void refresh(); });
    host.say(`${name} is down. ${keys.length ? `I found new places for its ${plural(keys.length, "piece")}${p.late ? `; ${p.late} will be cast later than planned` : ", all on the same days"}.` : "Its pieces found no place."}${tail}`, keys.length ? [{ label: "Accept", run: () => void core.accept(keys) }, undo] : [undo]);
  };

  const mouldUp: PlanActions["mouldUp"] = async (mouldId) => {
    const m = L().maps.mouldById.get(mouldId);
    if (!m || m.down_from === null) return;
    if (!(await setDown(m, { down_from: null, down_to: null, down_note: null }))) return;
    const undo = host.undoable(async () => { await setDown(m, { down_from: m.down_from, down_to: m.down_to, down_note: m.down_note }); void refresh(); });
    host.say(`${mouldLabel(m)} is back in use.`, [undo]);
    void refresh();
  };

  /** True when at least one piece is planned again. */
  const sendBack = async (ids: string[]): Promise<boolean> => {
    let back = 0;
    for (let i = 0; i < ids.length; i += 500) {
      const r = await track(() => api<{ back: number; left: { sku: string; why: string }[] }>("DELETE", "/release", { ids: ids.slice(i, i + 500) }));
      if (!r.ok) { host.fail(r.error); break; }
      back += r.data.back;
    }
    await refresh();
    return back > 0;
  };
  const takeBack: PlanActions["takeBack"] = async (ids) => {
    if (await sendBack(ids)) host.say(ids.length === 1 ? "Taken back. The piece is planned again." : "Taken back. The pieces are planned again.");
  };

  const release: PlanActions["release"] = async () => {
    const l = L(), days = l.data.weeks[l.ui.week] ?? [], wired = l.data.ordersWired;
    const list = l.data.entries.filter((e) => days.includes(e.plan_date) && (!l.ui.projectId || e.project_id === l.ui.projectId)
      && (e.status === "planned" || (wired && e.status === "released" && e.erp_state !== "created")));
    if (!list.length) { host.say("Nothing new to release in this week."); return; }
    const go = async () => {
      // The number asked about is the number released: a change made a moment ago is shown first.
      if (await core.sync()) { host.say("Someone changed the plan just now. Look at it, then release again."); return; }
      const r = await track(() => api<ReleaseOutcome>("POST", "/release", { week: days[0], ...(l.ui.projectId ? { project_id: l.ui.projectId } : {}) }));
      if (!r.ok) { host.fail(r.error); return; }
      const o = r.data;
      const left = o.left.length ? ` ${o.left.length} left out: ${o.left.slice(0, 2).map((x) => `${x.sku} (${x.why})`).join("; ")}${o.left.length > 2 ? ` and ${o.left.length - 2} more` : ""}.` : "";
      await refresh();
      if (o.held) { host.say(`${o.held}${left}`); return; }
      if (!o.total) { host.say(`Nothing was released.${left}`); return; }
      const parts = [o.created && `${plural(o.created, "order")} made in D365`, o.waiting && `${plural(o.waiting, "piece")} released and waiting for D365`, o.failed && `${plural(o.failed, "piece")} refused by D365`].filter(Boolean);
      const out = new Set(o.left.map((x) => x.id)), fresh = list.filter((e) => e.status === "planned" && !out.has(e.id)).map((e) => e.id);
      host.say(`${parts.join(", ")}.${o.wired ? "" : " D365 does not take orders from here yet."}${left}`, o.created === 0 && fresh.length ? [host.undoable(async () => { await sendBack(fresh); })] : []);
    };
    const label = weekLabel(l.data, l.ui.week), when = label === "This week" ? "this week" : `the week ${label.toLowerCase().startsWith("from") ? `f${label.slice(1)}` : label}`;
    host.ask(wired ? `Send ${plural(list.length, "piece")} of ${when} to D365 as production orders?` : `Release ${plural(list.length, "piece")} of ${when}? D365 does not take orders from here yet, so they wait here.`,
      [{ label: wired ? "Send" : "Release", run: () => void go() }, { label: "Not now", run: () => {} }]);
  };

  return { propose, fillLines, mouldDown, mouldUp, release, takeBack };
}
