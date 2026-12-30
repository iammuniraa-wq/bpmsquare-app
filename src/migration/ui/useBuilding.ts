"use client";

// Keeps one building on screen: the view, the open floor, the status line, and every action that changes it. The screen draws; this decides what happened.
import { useCallback, useEffect, useRef, useState } from "react";
import type { BuildingView, FloorView } from "../modules/buildingView";
import type { FloorId } from "../modules/floors";
import type { ModuleId } from "../modules/types";
import { ApiError, buildingApi, errorText, needsUpdate as isUpdateError } from "./api";
import { announce } from "./buildingLogic";

export type OpenFloor = { id: FloorId; data: FloorView | null; loading: boolean; error: string | null };
export type Confirm = { card: string; option: string; value: string | null; text: string };
export type Doing = "answer" | "undo" | "later" | "say" | "load" | "read" | "hand" | null;

export const CHANGED_LINE = "That question changed. Here is the current one.";
export const NOT_SURE_LINE = "I am not sure which one you mean. Try the exact words of an answer.";

export type BuildingState = {
  view: BuildingView | null;
  loading: boolean;
  /** Why the building could not be read; the screen offers a retry. */
  error: string | null;
  /** The number of the database update that is still to run ("0287"), when the server says so. */
  update: string | null;
  /** The last action that failed. */
  problem: string | null;
  line: string;
  doing: Doing;
  company: string | null;
  floor: OpenFloor | null;
  confirm: Confirm | null;
  refresh: () => Promise<void>;
  choose: (card: string, option: string, value?: string, detail?: { except?: string[]; notThese?: string[] }) => Promise<boolean>;
  undo: () => Promise<void>;
  later: (card: string) => Promise<void>;
  say: (text: string, card: string | null) => Promise<void>;
  read: (again?: boolean) => Promise<void>;
  /** Loads the company; with floors, only those floors. */
  load: (system: "test" | "live", floors?: FloorId[]) => Promise<boolean>;
  pickCompany: (code: string) => void;
  openFloor: (id: FloorId) => Promise<void>;
  closeFloor: () => void;
  tick: (module: ModuleId, step: string, item: string, done: boolean, reason?: string) => Promise<void>;
  clearProblem: () => void;
  clearConfirm: () => void;
  setLine: (line: string) => void;
  /** Brings one question of a floor to the front. */
  showCard: (card: string) => Promise<void>;
};

export function useBuilding(id: string): BuildingState {
  const [view, setView] = useState<BuildingView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [update, setUpdate] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [line, setLine] = useState("");
  const [doing, setDoing] = useState<Doing>(null);
  const [company, setCompany] = useState<string | null>(null);
  const [floor, setFloor] = useState<OpenFloor | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const alive = useRef(true);
  const turn = useRef(0);
  const doingRef = useRef(false);
  const viewRef = useRef<BuildingView | null>(null);
  const companyRef = useRef<string | null>(null);
  const frontRef = useRef<string | null>(null);
  const floorRef = useRef<OpenFloor | null>(null);
  floorRef.current = floor;

  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const apply = useCallback((v: BuildingView, say?: string | null) => {
    if (!alive.current) return;
    const said = say ?? announce(viewRef.current, v);
    viewRef.current = v;
    setView(v);
    setUpdate(v.needs_update);
    if (said) setLine(said);
    if (!companyRef.current || !v.companies.some((c) => c.code === companyRef.current)) {
      companyRef.current = v.company;
      setCompany(v.company);
    }
  }, []);

  const refresh = useCallback(async () => {
    const mine = ++turn.current;
    try {
      const v = await buildingApi.get(id, companyRef.current, frontRef.current);
      if (mine !== turn.current) return;
      apply(v);
      setError(null);
    } catch (e) {
      if (!alive.current || mine !== turn.current) return;
      if (isUpdateError(e)) setUpdate("0287");
      setError(errorText(e));
    } finally {
      if (alive.current && mine === turn.current) setLoading(false);
    }
  }, [apply, id]);

  useEffect(() => { setLoading(true); void refresh(); }, [refresh]);

  /** One change at a time. A question that changed under the user (409) reloads and says so. */
  const act = useCallback(async (kind: Exclude<Doing, null>, job: () => Promise<boolean | void>): Promise<boolean> => {
    if (doingRef.current) return false;
    doingRef.current = true;
    setDoing(kind);
    setProblem(null);
    try {
      return (await job()) !== false;
    } catch (e) {
      if (!alive.current) return false;
      if (e instanceof ApiError && e.status === 409 && (kind === "answer" || kind === "later" || kind === "say")) {
        setLine(CHANGED_LINE);
        setConfirm(null);
        void refresh();
      } else setProblem(errorText(e));
      return false;
    } finally {
      doingRef.current = false;
      if (alive.current) setDoing(null);
    }
  }, [refresh]);

  const choose: BuildingState["choose"] = useCallback((card, option, value, detail) => act("answer", async () => {
    // The answer belongs to the card the person saw. One that is no longer in front was replaced under the pointer: nothing is sent.
    if (viewRef.current?.card?.id !== card) { setLine(CHANGED_LINE); return false; }
    frontRef.current = null;
    const label = viewRef.current.card.options.find((o) => o.id === option)?.label ?? "";
    const v = await buildingApi.answer(id, { card, option, ...(value !== undefined ? { value } : {}), ...(detail ? { detail } : {}) });
    setConfirm(null);
    setFloor(null);
    apply(v, label ? `${label}.` : null);
  }), [act, apply, id]);

  const undo = useCallback(async () => {
    await act("undo", async () => {
      frontRef.current = null;
      const label = viewRef.current?.undo?.label;
      apply(await buildingApi.undo(id), label ? `Undone: ${label}.` : "Undone.");
      setConfirm(null);
    });
  }, [act, apply, id]);

  const later = useCallback(async (card: string) => {
    await act("later", async () => { frontRef.current = null; apply(await buildingApi.later(id, card), "Moved to the end."); setConfirm(null); });
  }, [act, apply, id]);

  const openFloorNow = useCallback(async (fid: FloorId) => {
    const card = viewRef.current?.floors.find((f) => f.id === fid);
    if (!card) return;
    if (!card.available) {
      setFloor({ id: fid, loading: false, error: null, data: { floor: card, company: companyRef.current, cards: [], items: [], hand: [], not_used: [] } });
      return;
    }
    setFloor({ id: fid, data: null, loading: true, error: null });
    try {
      const data = await buildingApi.floor(id, fid, companyRef.current);
      if (alive.current) setFloor((cur) => (cur && cur.id === fid ? { id: fid, data, loading: false, error: null } : cur));
    } catch (e) {
      if (alive.current) setFloor((cur) => (cur && cur.id === fid ? { id: fid, data: null, loading: false, error: errorText(e) } : cur));
    }
  }, [id]);

  const say: BuildingState["say"] = useCallback(async (text, card) => {
    await act("say", async () => {
      const r = await buildingApi.say(id, text, card);
      if (r.view) apply(r.view);
      switch (r.did) {
        case "answered": setConfirm(null); setFloor(null); setLine(r.say ?? (viewRef.current?.undo ? `${viewRef.current.undo.label}.` : "Done.")); break;
        case "undone": setConfirm(null); setLine(r.say ?? "Undone."); break;
        case "later": setConfirm(null); setLine(r.say ?? "Moved to the end."); break;
        case "show": if (r.floor) await openFloorNow(r.floor); break;
        case "confirm": if (r.confirm && card) { setConfirm({ card, option: r.confirm.option, value: r.confirm.value, text: r.confirm.text }); setLine(r.confirm.text); } break;
        case "said": setLine(r.say ?? ""); break;
        default: setLine(r.say ?? NOT_SURE_LINE);
      }
    });
  }, [act, apply, id, openFloorNow]);

  const read = useCallback(async (again = false) => {
    await act("read", async () => { apply(await buildingApi.read(id, again), "Reading D365."); });
  }, [act, apply, id]);

  const load: BuildingState["load"] = useCallback((system, floors) => act("load", async () => {
    const code = companyRef.current;
    if (!code) return false;
    const v = await buildingApi.load(id, code, system, floors);
    if (floors?.length) setFloor(null);
    apply(v, `Loading ${code}.`);
  }), [act, apply, id]);

  const pickCompany = useCallback((code: string) => {
    companyRef.current = code;
    frontRef.current = null;
    setCompany(code);
    setFloor(null);
    setConfirm(null);
    void refresh();
  }, [refresh]);

  const closeFloor = useCallback(() => setFloor(null), []);

  const showCard = useCallback(async (card: string) => {
    frontRef.current = card;
    setFloor(null);
    setConfirm(null);
    await refresh();
    if (viewRef.current?.card?.id !== card) setLine("That question is not open now.");
  }, [refresh]);

  const tick = useCallback(async (module: ModuleId, step: string, item: string, done: boolean, reason?: string) => {
    await act("hand", async () => {
      const data = await buildingApi.hand(id, { module, step, item, done, ...(reason ? { reason } : {}) });
      if (alive.current) setFloor((cur) => (cur ? { ...cur, data } : cur));
      await refresh();
    });
  }, [act, id, refresh]);

  return {
    view, loading, error, update, problem, line, doing, company, floor, confirm,
    refresh, choose, undo, later, say, read, load, pickCompany, openFloor: openFloorNow, closeFloor, tick,
    clearProblem: () => setProblem(null), clearConfirm: () => setConfirm(null), setLine, showCard,
  };
}

/** A small true/false that survives a reload, kept per project in the browser. Server renders the default. */
export function useRemembered(key: string, initial: boolean): [boolean, (v: boolean) => void] {
  const [value, setValue] = useState(initial);
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(key);
      if (raw === "1") setValue(true);
      else if (raw === "0") setValue(false);
    } catch { /* storage is off: the default stays */ }
  }, [key]);
  const set = useCallback((v: boolean) => {
    setValue(v);
    try { window.localStorage.setItem(key, v ? "1" : "0"); } catch { /* storage is off: it lasts until the page closes */ }
  }, [key]);
  return [value, set];
}
