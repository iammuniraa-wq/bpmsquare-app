import { freeSlot, lineState, mouldLabel, placementProblem } from "@/lib/productionPlan/rules";
import type { PlaceResult, PlanBoard, PlanEntry, PlanItem, PlanSettings, Suggestion } from "@/lib/productionPlan/types";
import { api, chunks } from "./planApi";
import type { Host, Live } from "./planHost";
import { draftEntry, firstFree, itemsWith, letterOf, pickProblem, withPiece, weekOf, type PlaceCtx } from "./planPlace";
import type { ItemPatch, Pick as Held } from "./planStore";
import { dayShort, plural } from "./planUi";

// The writes of the Production plan screen. Each one changes the screen first, asks the server, and on a refusal puts the screen back and says the
// server's words. Every change that can be undone says so, with an Undo that is also what Ctrl+Z does.

const ctxOf = (l: Live): PlaceCtx => ({ data: l.data, ...l.maps });

/** The board without these pieces: their places are free and their numbers are not planned any more. */
export function withoutEntries(d: PlanBoard, gone: readonly PlanEntry[]): PlanBoard {
  const ids = new Set(gone.map((g) => g.id));
  let items = d.items;
  for (const g of gone) { const it = items.find((i) => i.id === g.element_item_id); if (it) items = itemsWith(items, withPiece(it, g.piece_no, ".")); }
  return { ...d, entries: d.entries.filter((e) => !ids.has(e.id)), items };
}
/** The board with these pieces on it (only those inside the days shown). */
export function withEntries(d: PlanBoard, add: readonly PlanEntry[]): PlanBoard {
  const shown = new Set(d.weeks.flat());
  let items = d.items;
  for (const a of add) { const it = items.find((i) => i.id === a.element_item_id); if (it) items = itemsWith(items, withPiece(it, a.piece_no, letterOf(a.status))); }
  return { ...d, entries: [...d.entries, ...add.filter((a) => shown.has(a.plan_date))], items };
}

export function createCore(host: Host) {
  let inflight = 0, rseq = 0;
  const L = () => host.live();

  const track = async <T,>(fn: () => Promise<T>): Promise<T> => {
    inflight++; host.busy(1);
    try { return await fn(); } finally { inflight--; host.busy(-1); }
  };

  /** What is where, as one text: tells whether a reload brought a change made by someone else. */
  const placesOf = (d: PlanBoard) => d.entries.map((e) => `${e.element_item_id}/${e.piece_no}@${e.mould_id}/${e.plan_date}/${e.status}`).sort().join();
  /** Looks whether the plan changed on the server and loads it when it did. True = other people's changes are now on the screen. Quiet when there is no connection. */
  const sync = async (): Promise<boolean> => {
    const l = L();
    if (inflight > 0 || l.ui.pick || !l.data.stamp) return false;
    const r = await api<{ stamp: string | null }>("GET", "/stamp");
    if (!r.ok || !r.data.stamp || inflight > 0 || r.data.stamp === L().data.stamp) return false;
    const before = placesOf(L().data);
    // Compared with what came back, not with L(): the screen has not drawn the new board yet when this line runs.
    const now = await refresh();
    return !!now && placesOf(now) !== before;
  };

  /** Loads the board again. Gives what was loaded, or null when it was not used. */
  const refresh = async (day?: string): Promise<PlanBoard | null> => {
    const l = L(), mine = ++rseq;
    const q = new URLSearchParams({ week: day && weekOf(l.data.weeks, day) < 0 ? day : l.data.weekStart });
    if (l.projectProp) q.set("project", l.projectProp);
    const r = await api<PlanBoard>("GET", `?${q}`);
    if (mine !== rseq || inflight > 0) return null;
    if (!r.ok) { host.fail(r.error); return null; }
    host.setData(r.data);
    if (day) { const i = weekOf(r.data.weeks, day); if (i >= 0) host.setUi({ week: i }); }
    return r.data;
  };

  const removeSuggestions = (keys: ReadonlySet<string>) => host.setSuggestions((s) => s.filter((x) => !keys.has(x.key)));
  const drop = (keys: string[]) => removeSuggestions(new Set(keys));

  const moveEntry = async (entryId: string, mouldId: string, day: string): Promise<void> => {
    const l = L(), e = l.maps.entryById.get(entryId), mould = l.maps.mouldById.get(mouldId);
    if (!e || !mould) return;
    const from = { mould_id: e.mould_id, plan_date: e.plan_date, slot_no: e.slot_no };
    const slot = mould.board === "precast" ? freeSlot(mould, day, l.data.entries, e.id) : null;
    const apply = (to: { mould_id: string; plan_date: string; slot_no: number | null }) => host.setData((d) => ({ ...d, entries: d.entries.map((x) => (x.id === entryId ? { ...x, ...to } : x)) }));
    apply({ mould_id: mouldId, plan_date: day, slot_no: slot });
    const r = await track(() => api("PATCH", `/entries/${entryId}`, { mould_id: mouldId, plan_date: day }));
    if (!r.ok) { apply(from); host.fail(r.error); return; }
    const undo = host.undoable(async () => {
      apply(from);
      const back = await track(() => api("PATCH", `/entries/${entryId}`, { mould_id: from.mould_id, plan_date: from.plan_date }));
      if (!back.ok) host.fail(back.error);
      void refresh();
    });
    host.say(`Moved to ${mould.board === "precast" ? `mould ${mouldLabel(mould)}` : mould.name}, ${dayShort(day)}.`, [undo]);
    void refresh();
  };

  const placeMany = async (pick: Held, mouldId: string, day: string, count = 1): Promise<void> => {
    const l = L();
    const problem = pickProblem(ctxOf(l), pick, mouldId, day);
    if (problem) { host.say(problem); return; }
    host.setUi({ pick: null });
    if (pick.kind === "entry") return moveEntry(pick.entryId, mouldId, day);
    const mould = l.maps.mouldById.get(mouldId)!;
    let item = l.maps.itemById.get(pick.itemId)!;
    const on = [...l.data.entries], drafts: PlanEntry[] = [];
    for (let k = 0; k < Math.max(1, count) && item.remaining > 0; k++) {
      if (k > 0 && placementProblem({ element: item, mould, day, today: l.data.today, settings: l.data.settings, entries: on })) break;
      const no = firstFree(item);
      if (!no) break;
      const d = draftEntry(item, mould, day, no, on);
      on.push(d); drafts.push(d); item = withPiece(item, no, "p");
    }
    if (!drafts.length) return;
    host.setData((d) => ({ ...d, entries: [...d.entries, ...drafts], items: itemsWith(d.items, item) }));
    const r = await track(() => api<PlaceResult>("POST", "/entries", { places: drafts.map((x) => ({ element_item_id: x.element_item_id, mould_id: x.mould_id, plan_date: x.plan_date })), source: "user" }));
    if (!r.ok) { host.setData((d) => withoutEntries(d, drafts)); host.fail(r.error); return; }
    const refused = new Set(r.data.refused.map((x) => x.index));
    const bad = drafts.filter((_, i) => refused.has(i)), good = drafts.filter((_, i) => !refused.has(i)), placed = r.data.placed;
    host.setData((d) => withEntries(withoutEntries(d, [...good, ...bad]), placed));
    if (!placed.length) { host.say(r.data.refused[0]?.why ?? "That place could not be used."); return; }
    const undo = host.undoable(async () => {
      host.setData((d) => withoutEntries(d, placed));
      const back = await track(() => api("DELETE", "/entries", { ids: placed.map((p) => p.id) }));
      if (!back.ok) host.fail(back.error);
      void refresh();
    });
    const used = mould.board === "hollow_core" ? lineState(mould, day, [...l.data.entries, ...placed]).used : 0;
    const ok = mould.board === "hollow_core" ? `${plural(placed.length, "slab")} placed, ${Math.round(used * 10) / 10} of ${mould.length_m ?? 125} m used.` : `Placed on mould ${mouldLabel(mould)}, ${dayShort(day)}.`;
    host.say(r.data.refused.length ? `${ok} ${r.data.refused[0].why}` : ok, [undo]);
    void refresh();
  };

  const takeOff = async (entryIds: string[]): Promise<void> => {
    const l = L();
    const list = entryIds.map((id) => l.maps.entryById.get(id)).filter((e): e is PlanEntry => !!e);
    const cast = list.filter((e) => e.status === "cast");
    const gone = list.filter((e) => e.status !== "cast");
    if (!gone.length) { host.say(cast.length ? `${cast[0].sku} is cast and cannot be taken off.` : "Nothing to take off."); return; }
    host.setOpened(null);
    host.setData((d) => withoutEntries(d, gone));
    const r = await track(() => api("DELETE", "/entries", { ids: gone.map((g) => g.id) }));
    if (!r.ok) { host.setData((d) => withEntries(d, gone)); host.fail(r.error); return; }
    const undo = host.undoable(async () => {
      const back = await track(() => api<PlaceResult>("POST", "/entries", { places: gone.map((g) => ({ element_item_id: g.element_item_id, mould_id: g.mould_id, plan_date: g.plan_date })), source: "user" }));
      if (!back.ok) host.fail(back.error);
      await refresh();
    });
    host.say(cast.length ? `Taken off the board. ${plural(cast.length, "cast piece")} stayed.` : "Taken off the board.", [undo]);
    void refresh();
  };

  const markCast = async (entryId: string, cast: boolean): Promise<void> => {
    const e = L().maps.entryById.get(entryId);
    if (!e) return;
    const set = (status: PlanEntry["status"]) => host.setData((d) => ({ ...d, entries: d.entries.map((x) => (x.id === entryId ? { ...x, status } : x)), items: d.items.map((i) => (i.id === e.element_item_id ? withPiece(i, e.piece_no, letterOf(status)) : i)) }));
    set(cast ? "cast" : "planned");
    const r = await track(() => api("PATCH", `/entries/${entryId}`, { cast }));
    if (!r.ok) { set(e.status); host.fail(r.error); return; }
    host.setOpened(null);
    const undo = host.undoable(async () => {
      set(e.status);
      const back = await track(() => api("PATCH", `/entries/${entryId}`, { cast: !cast }));
      if (!back.ok) host.fail(back.error);
      void refresh();
    });
    host.say(cast ? "Marked as cast. The building shows it as concrete." : "Marked as not cast.", [undo]);
    void refresh();
  };

  const accept = async (keys?: string[]): Promise<void> => {
    const l = L(), want = keys ? new Set(keys) : null;
    const list = l.suggestions.filter((s) => !want || want.has(s.key));
    if (!list.length) { host.say("There is nothing to accept."); return; }
    const sku = (s: Suggestion) => l.maps.itemById.get(s.element_item_id)?.sku ?? "A piece";
    const placed: PlanEntry[] = [], moved: { id: string; from: { mould_id: string; plan_date: string } }[] = [], done = new Set<string>(), refused: string[] = [];
    await track(async () => {
      for (const c of chunks(list.filter((s) => s.entry_id), 500)) {
        const r = await api("POST", "/entries/move", { moves: c.map((s) => ({ id: s.entry_id!, mould_id: s.mould_id, plan_date: s.plan_date })) });
        if (!r.ok) { refused.push(`${sku(c[0])} (${r.error})`); continue; }
        for (const s of c) { const e = l.maps.entryById.get(s.entry_id!); if (e) moved.push({ id: e.id, from: { mould_id: e.mould_id, plan_date: e.plan_date } }); done.add(s.key); }
      }
      for (const c of chunks(list.filter((s) => !s.entry_id), 500)) {
        const r = await api<PlaceResult>("POST", "/entries", { places: c.map((s) => ({ element_item_id: s.element_item_id, mould_id: s.mould_id, plan_date: s.plan_date })), source: "suggested" });
        if (!r.ok) { refused.push(`${sku(c[0])} (${r.error})`); continue; }
        placed.push(...r.data.placed);
        for (const f of r.data.refused) refused.push(`${f.sku} (${f.why})`);
        for (const s of c) done.add(s.key);
      }
    });
    const movedIds = new Map(list.filter((s) => s.entry_id && done.has(s.key)).map((s) => [s.entry_id!, s]));
    host.setData((d) => {
      const moved = { ...d, entries: d.entries.map((e) => { const s = movedIds.get(e.id); return s ? { ...e, mould_id: s.mould_id, plan_date: s.plan_date } : e; }) };
      return withEntries(moved, placed);
    });
    removeSuggestions(done);
    const n = placed.length + moved.length;
    const bad = refused.length ? ` ${refused.length} refused: ${refused.slice(0, 2).join("; ")}${refused.length > 2 ? ` and ${refused.length - 2} more` : ""}.` : "";
    if (!n) { host.say(refused.length ? `Nothing was planned.${bad}` : "There is nothing to accept."); return; }
    const undo = host.undoable(async () => {
      host.setData((d) => withoutEntries(d, placed));
      if (placed.length) await track(() => api("DELETE", "/entries", { ids: placed.map((p) => p.id) }));
      if (moved.length) await track(() => api("POST", "/entries/move", { moves: moved.map((m) => ({ id: m.id, ...m.from })) }));
      await refresh();
    });
    host.say(`${plural(n, "piece")} planned.${bad}`, [undo]);
    void refresh();
  };

  return { L, track, refresh, sync, accept, drop, placeMany, takeOff, markCast, removeSuggestions };
}
export type Core = ReturnType<typeof createCore>;

const SHAPE_KEYS = ["width_mm", "height_mm", "thickness_mm", "strands", "openings"] as const;

export function createItemActions(host: Host, core: Core) {
  const { track, refresh } = core;
  const patched = (i: PlanItem, p: ItemPatch): PlanItem => {
    const next: PlanItem = { ...i, shape: { ...i.shape }, sources: { ...i.sources } };
    for (const k of SHAPE_KEYS) if (k in p) { (next.shape as Record<string, unknown>)[k] = p[k] ?? null; next.sources[k] = "user"; }
    for (const k of ["side", "board", "group_key"] as const) if (k in p) { (next as Record<string, unknown>)[k] = p[k] ?? null; next.sources[k] = "user"; }
    return next;
  };
  const saveItem = async (itemId: string, patch: ItemPatch): Promise<boolean> => {
    const before = core.L().maps.itemById.get(itemId);
    if (!before) return false;
    host.setData((d) => ({ ...d, items: itemsWith(d.items, patched(d.items.find((i) => i.id === itemId) ?? before, patch)) }));
    const r = await track(() => api("PATCH", `/items/${itemId}`, patch));
    if (!r.ok) { host.setData((d) => ({ ...d, items: itemsWith(d.items, before) })); host.fail(r.error); return false; }
    void refresh();
    return true;
  };
  const readDrawing = async (itemId: string): Promise<boolean> => {
    const r = await track(() => api<{ ok: true; found: string[] }>("POST", `/items/${itemId}/read`));
    if (!r.ok) { host.fail(r.error); return false; }
    await refresh();
    host.say(r.data.found?.length ? `Read from the drawing: ${r.data.found.join(", ")}.` : "The drawing had nothing new to read.");
    return true;
  };
  const saveNeed = async (need: { project_id: string; building: string; side: string; need_by: string | null }): Promise<void> => {
    const before = core.L().data;
    const same = (n: { project_id: string; building: string; side: string }) => n.project_id === need.project_id && n.building === need.building && n.side === need.side;
    host.setData((d) => ({
      ...d, needs: [...d.needs.filter((n) => !same(n)), ...(need.need_by ? [{ ...need, need_by: need.need_by }] : [])],
      items: d.items.map((i) => (i.project_id === need.project_id && (i.building ?? "") === need.building && (i.side ?? "") === need.side ? { ...i, need_by: need.need_by } : i)),
    }));
    const r = await track(() => api("PUT", "/needs", need));
    if (!r.ok) { host.setData((d) => ({ ...d, needs: before.needs, items: d.items.map((i) => { const b = before.items.find((x) => x.id === i.id); return b ? { ...i, need_by: b.need_by } : i; }) })); host.fail(r.error); return; }
    void refresh();
  };
  const saveSettings = async (s: Partial<PlanSettings>): Promise<boolean> => {
    const before = core.L().data.settings;
    host.setData((d) => ({ ...d, settings: { ...d.settings, ...s } }));
    const r = await track(() => api("PATCH", "/settings", s));
    if (!r.ok) { host.setData((d) => ({ ...d, settings: before })); host.fail(r.error); return false; }
    await refresh();
    return true;
  };
  return { saveItem, readDrawing, saveNeed, saveSettings };
}
