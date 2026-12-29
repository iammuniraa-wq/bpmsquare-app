"use client";

// The screens' only way to the server: one typed helper per address of the contract, and useProject, which keeps a project on screen up to date.
import type { BuildView } from "../api/build";
import { useCallback, useEffect, useRef, useState } from "react";
import type {
  AccessMode, CompanyMap, FieldRule, ListId, ObjectDetail, ObjectId, ProjectKind, ProjectListItem, ProjectView, RecordState, RecordView, SourceType,
  SystemRole, TargetType, TotalsView,
} from "../contract";

import type { CorrectionsView, ExistsView, Intake, ModulesView, ModuleView, PushResult, PushView, StepDetail } from "../modules/views";
import type { AnswerBody, BuildingView, FloorView, ItemDetail, RecordState as ItemRecordState, SayResult } from "../modules/buildingView";
import type { FloorId } from "../modules/floors";
import type { ModuleId } from "../modules/types";

export type { Intake };
export const API_BASE = "/api/migration";

/** Where the screens live. The page files (package N) mount the components on these addresses. */
export const paths = {
  list: "/migration",
  create: "/migration/new",
  project: (id: string, tab?: string): string => `/migration/${id}${tab && tab !== "over" ? `?tab=${tab}` : ""}`,
  object: (id: string, object: ObjectId, tab?: string): string => `/migration/${id}/${object}${tab && tab !== "fields" ? `?tab=${tab}` : ""}`,
};

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly needsUpdate = false) {
    super(message);
    this.name = "ApiError";
  }
}
export const needsUpdate = (e: unknown): boolean => e instanceof ApiError && e.needsUpdate;
export const errorText = (e: unknown): string => (e instanceof ApiError ? e.message : "The server did not answer. Check the connection and try again.");

const FALLBACK: Record<number, string> = { 403: "Only an administrator can do this.", 404: "Not found.", 409: "Another run is still going." };

export async function request<T>(method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    const form = typeof FormData !== "undefined" && body instanceof FormData;
    res = await fetch(`${API_BASE}/${path}`, {
      method, credentials: "same-origin", cache: "no-store",
      headers: body === undefined || form ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : form ? (body as FormData) : JSON.stringify(body),
    });
  } catch {
    throw new ApiError("The server did not answer. Check the connection and try again.", 0);
  }
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const d = (data ?? {}) as { error?: unknown; needs_update?: unknown };
    throw new ApiError(typeof d.error === "string" && d.error ? d.error : FALLBACK[res.status] ?? "Something went wrong. Try again.", res.status, d.needs_update === true);
  }
  return data as T;
}

export type CopyInput = {
  from_project?: string; old_code: string; new_code: string; new_name: string; currency: string;
  objects: ("setup" | "master" | "balances")[]; restart_numbers: boolean;
  /** Several new companies (a split). The first is also new_code, new_name and currency. */
  targets?: { code: string; name: string; currency: string }[];
};
export type NewProjectInput = { name: string; kind: ProjectKind; source_type: SourceType; target_type: TargetType; access: AccessMode; cutover?: string | null; copy?: CopyInput; /** How the project starts (section 3 of docs/design/migration-2050.md). The server keeps it in options.start. */ start?: "copy" | "fresh" | "move" };
export type SystemInput = { url: string; directory_id: string; client_id: string; client_secret?: string };
export type TestAnswer = { ok: boolean; message: string };
export type ProjectAction = "read" | "check" | "runs" | "stop" | "sign" | "final" | "clear";
export type ValueInput = { list: ListId; old_value: string; new_value: string | null };
export type RecordsPage = { rows: RecordView[]; next: string | null };
export type RecordsQuery = { state?: RecordState | ""; after?: string | null; q?: string };

const p = (id: string): string => `projects/${encodeURIComponent(id)}`;

export const buildApi = {
  get: (id: string) => request<BuildView>("GET", `${p(id)}/build`),
  /** Reads D365 (read only) and keeps what it said. */
  check: (id: string) => request<BuildView>("POST", `${p(id)}/build/check`),
  mark: (id: string, level: string, done: boolean) => request<BuildView>("PUT", `${p(id)}/build/levels/${encodeURIComponent(level)}`, { done }),
};

const q = (company: string | null | undefined): string => (company ? `?company=${encodeURIComponent(company)}` : "");

/** The building screen's routes (section 9 of docs/design/migration-2050.md): one function each. */
export const buildingApi = {
  /** `card` asks for one particular question to be the one shown (a floor's open or answered card). */
  get: (id: string, company?: string | null, card?: string | null) => {
    const qs = new URLSearchParams();
    if (company) qs.set("company", company);
    if (card) qs.set("card", card);
    const tail = qs.toString();
    return request<BuildingView>("GET", `${p(id)}/building${tail ? `?${tail}` : ""}`);
  },
  /** Plans the reading of D365. `again` drops what was kept of the field lists too. */
  read: (id: string, again = false) => request<BuildingView>("POST", `${p(id)}/building/read`, again ? { again: true } : {}),
  answer: (id: string, body: AnswerBody) => request<BuildingView>("POST", `${p(id)}/building/answer`, body),
  undo: (id: string) => request<BuildingView>("DELETE", `${p(id)}/building/answer`),
  later: (id: string, card: string) => request<BuildingView>("POST", `${p(id)}/building/later`, { card }),
  say: (id: string, text: string, card: string | null) => request<SayResult>("POST", `${p(id)}/building/say`, { text, card }),
  floor: (id: string, floor: FloorId, company?: string | null) => request<FloorView>("GET", `${p(id)}/building/floors/${encodeURIComponent(floor)}${q(company)}`),
  item: (id: string, module: ModuleId, step: string, company?: string | null, state?: ItemRecordState | null) => {
    const qs = new URLSearchParams();
    if (company) qs.set("company", company);
    if (state) qs.set("state", state);
    const tail = qs.toString();
    return request<ItemDetail>("GET", `${p(id)}/building/items/${encodeURIComponent(module)}/${encodeURIComponent(step)}${tail ? `?${tail}` : ""}`);
  },
  /** Holds the button: loads one company, floor by floor, into the test system (or the live one after sign-off). */
  load: (id: string, company: string, system: "test" | "live", floors?: FloorId[]) => request<BuildingView>("POST", `${p(id)}/building/load`, { company, system, ...(floors?.length ? { floors } : {}) }),
  hand: (id: string, body: { module: ModuleId; step: string; item: string; done: boolean; reason?: string }) => request<FloorView>("POST", `${p(id)}/building/hand`, body),
};

const m = (id: string, module: string): string => `${p(id)}/modules/${encodeURIComponent(module)}`;
const st = (id: string, module: string, step: string): string => `${m(id, module)}/steps/${encodeURIComponent(step)}`;

export const modulesApi = {
  list: (id: string) => request<ModulesView>("GET", `${p(id)}/modules`),
  /** One file per request: the host refuses bodies above 4.5 MB. `place` = "module:step" for a data file that was not placed. */
  drop: (id: string, file: File, place?: string) => {
    const form = new FormData();
    form.set("file", file);
    if (place) form.set("place", place);
    return request<{ results: Intake[] }>("POST", `${p(id)}/modules/files`, form);
  },
  /** A file over MAX_SEND: sent straight to private storage, then read by the server from there. */
  dropLarge: async (id: string, file: File, place?: string) => {
    const { bucket, targets } = await request<{ bucket: string; targets: { path: string; token: string }[] }>("POST", `${p(id)}/modules/files/prepare`, { files: [{ name: file.name, size: file.size }] });
    const { uploadToStaging } = await import("../host/upload");
    if (!(await uploadToStaging(bucket, targets[0].path, targets[0].token, file))) throw new ApiError(`${file.name} could not be sent. Check the connection and try again.`, 0);
    return request<{ results: Intake[] }>("POST", `${p(id)}/modules/files/staged`, { path: targets[0].path, name: file.name, place: place ?? null });
  },
  readFile: (id: string, fileId: string, confirm?: boolean) => request<{ results: Intake[] }>("POST", `${p(id)}/modules/files/${encodeURIComponent(fileId)}/read${confirm ? "?confirm=1" : ""}`),
  /** The server collects the file behind the link. */
  link: (id: string, url: string, place?: string) => request<{ results: Intake[] }>("POST", `${p(id)}/building/link`, { url, ...(place ? { place } : {}) }),
  setInput: (id: string, module: string, step: string, input: "system" | "file" | "link") => request<{ ok: true }>("PUT", `${m(id, module)}/steps/${encodeURIComponent(step)}/input`, { input }),
  removeFile: (id: string, fileId: string) => request<{ ok: true }>("DELETE", `${p(id)}/modules/files/${encodeURIComponent(fileId)}`),
  module: (id: string, module: string) => request<ModuleView>("GET", m(id, module)),
  answer: (id: string, module: string, key: string, value: string | null) => request<ModuleView>("PUT", `${m(id, module)}/answers`, { key, value }),
  prereq: (id: string, module: string, prereq: string, done: boolean) => request<ModuleView>("PUT", `${m(id, module)}/prereqs/${encodeURIComponent(prereq)}`, { done }),
  load: (id: string, module: string) => request<ProjectView>("POST", `${m(id, module)}/load`),
  step: (id: string, module: string, step: string) => request<StepDetail>("GET", st(id, module, step)),
  templateUrl: (id: string, module: string, step: string): string => `${API_BASE}/${st(id, module, step)}/template`,
  dataUrl: (id: string, module: string, step: string): string => `${API_BASE}/${st(id, module, step)}/data`,
  stepFile: (id: string, module: string, step: string, file: File) => {
    const form = new FormData();
    form.set("file", file);
    return request<StepDetail>("POST", `${st(id, module, step)}/file`, form);
  },
  readFields: (id: string, module: string, step: string, entity?: string) => request<StepDetail>("POST", `${st(id, module, step)}/fields`, entity ? { entity } : {}),
  propose: (id: string, module: string, step: string) => request<StepDetail>("POST", `${st(id, module, step)}/propose`),
  decide: (id: string, module: string, step: string, d: { approve: string[]; reject: string[] }) => request<StepDetail>("PATCH", `${st(id, module, step)}/proposal`, d),
  check: (id: string, module: string, step: string) => request<StepDetail>("POST", `${st(id, module, step)}/check`),
  approve: (id: string, module: string, step: string) => request<StepDetail>("POST", `${st(id, module, step)}/approve`),
  reopen: (id: string, module: string, step: string) => request<StepDetail>("DELETE", `${st(id, module, step)}/approve`),
  tick: (id: string, module: string, step: string, item: string, done: boolean) => request<StepDetail>("POST", `${st(id, module, step)}/tick`, { item, done }),
  proposePosting: (id: string, module: string, step: string) => request<StepDetail>("POST", `${st(id, module, step)}/posting`),
  postingAccount: (id: string, module: string, step: string, group: string | null, account: string) => request<StepDetail>("PUT", `${st(id, module, step)}/account`, { group, account }),
  confirmPosting: (id: string, module: string, step: string) => request<StepDetail>("POST", `${st(id, module, step)}/confirm`),
  move: (id: string, module: string, step: string, move: "as_is" | "change" | "skip") => request<{ move: string }>("PUT", `${st(id, module, step)}/move`, { move }),
  corrections: (id: string, module: string) => request<CorrectionsView>("GET", `${m(id, module)}/corrections`),
  fix: (id: string, module: string, step: string, fix: { field: string; to: string; row?: number; from?: string }) => request<CorrectionsView>("POST", `${st(id, module, step)}/fix`, fix),
  /** Reads D365 (read only) and says per step what is already there. */
  exists: (id: string, module: string, company?: string | null) => request<ExistsView>("POST", `${m(id, module)}/exists`, company ? { company } : {}),
  push: (id: string, module: string, company?: string | null) => request<PushView>("GET", `${m(id, module)}/push${company ? `?company=${encodeURIComponent(company)}` : ""}`),
  pushNext: (id: string, module: string, company?: string | null) => request<PushResult>("POST", `${m(id, module)}/push`, company ? { company } : {}),
  markPushed: (id: string, module: string, step: string, done: boolean, company?: string | null) => request<PushView>("POST", `${m(id, module)}/push/mark`, { step, done, company: company ?? undefined }),
  recon: (id: string, module: string, step: string, body: { gl?: Record<string, number>; accept?: { reason: string } | null }) => request<StepDetail>("PUT", `${st(id, module, step)}/recon`, body),
};

export const api = {
  projects: () => request<ProjectListItem[]>("GET", "projects"),
  createProject: (input: NewProjectInput) => request<{ id: string }>("POST", "projects", input),
  project: (id: string) => request<ProjectView>("GET", p(id)),
  patchProject: (id: string, patch: { name?: string; cutover?: string | null; control_accounts?: string[]; dimension_order?: string | null }) => request<unknown>("PATCH", p(id), patch),
  deleteProject: (id: string) => request<unknown>("DELETE", p(id)),
  /** A blank or missing secret keeps the stored one. */
  saveSystem: (id: string, role: SystemRole, input: SystemInput) => request<unknown>("PUT", `${p(id)}/systems/${role}`, input),
  testSystem: (id: string, role: SystemRole) => request<TestAnswer>("POST", `${p(id)}/systems/${role}/test`),
  /** The token is shown once; asking again revokes the one before. */
  newBridgeToken: (id: string) => request<{ token: string }>("POST", `${p(id)}/bridge`),
  /** Switches the token off; the program on the server is refused from then on. */
  revokeBridge: (id: string) => request<ProjectView>("DELETE", `${p(id)}/bridge`),
  bridgeProgramUrl: (id: string): string => `${API_BASE}/${p(id)}/bridge/program`,
  saveCompanies: (id: string, rows: CompanyMap[]) => request<unknown>("PUT", `${p(id)}/companies`, { rows }),
  patchObject: (id: string, object: ObjectId, patch: { included?: boolean; fields?: FieldRule[] }) => request<unknown>("PATCH", `${p(id)}/objects/${object}`, patch),
  object: (id: string, object: ObjectId) => request<ObjectDetail>("GET", `${p(id)}/objects/${object}`),
  readModel: (id: string, object: ObjectId) => request<ObjectDetail>("POST", `${p(id)}/objects/${object}/model`),
  propose: (id: string, object: ObjectId) => request<ObjectDetail>("POST", `${p(id)}/objects/${object}/propose`),
  decideProposal: (id: string, object: ObjectId, d: { approve: string[]; reject: string[] }) => request<ObjectDetail>("PATCH", `${p(id)}/objects/${object}/proposal`, d),
  putKeep: (id: string, object: ObjectId, keep: { column: string; match: "equals" | "starts_with"; values: string[] } | null) => request<ObjectDetail>("PUT", `${p(id)}/objects/${object}/keep`, { keep }),
  records: (id: string, object: ObjectId, q: RecordsQuery = {}) => {
    const qs = new URLSearchParams();
    if (q.state) qs.set("state", q.state);
    if (q.after) qs.set("after", q.after);
    if (q.q) qs.set("q", q.q);
    const tail = qs.toString();
    return request<RecordsPage>("GET", `${p(id)}/objects/${object}/records${tail ? `?${tail}` : ""}`);
  },
  templateUrl: (id: string, object: ObjectId): string => `${API_BASE}/${p(id)}/objects/${object}/template`,
  uploadFile: (id: string, object: ObjectId, file: File, company: string, packed = false) => {
    const form = new FormData();
    form.set("file", file);
    form.set("company", company);
    if (packed) form.set("packed", "1");
    return request<{ rows: number; columns: string[] }>("POST", `${p(id)}/objects/${object}/file`, form);
  },
  saveValues: (id: string, rows: ValueInput[]) => request<unknown>("PUT", `${p(id)}/values`, { rows }),
  /** read | check | runs (a test run) | stop | sign | final | clear. Answers with the project as it is afterwards. */
  action: (id: string, action: ProjectAction) => request<ProjectView>("POST", `${p(id)}/${action}`),
  totals: (id: string) => request<TotalsView>("GET", `${p(id)}/totals`),
  checkTotal: (id: string, input: { run_id: string; metric: string; company: string; checked: boolean }) => request<TotalsView>("PUT", `${p(id)}/checked`, input),
  tick: (id: string) => request<ProjectView>("POST", `${p(id)}/tick`),
};

/** What every tab of the project screen receives (Overview, Companies, DataTab, RunsTab, TotalsTab). */
export type TabProps = {
  id: string;
  view: ProjectView;
  /** An action of NextAction (tab:<id>, object:<object>:<tab>, connect:<role>, bridge, upload, read, run, sign, final) or check, stop. */
  act: (action: string) => void;
  reload: () => Promise<void>;
  setView: (v: ProjectView) => void;
};

// ---- the tick loop ---------------------------------------------------------------------------------------------------------------------

export const TICK_GAP_MS = 3000;
const TICK_RETRY_MS = 10000;

export type TickerDeps<V extends { activity: unknown } = ProjectView> = {
  tick: () => Promise<V>;
  onView: (v: V) => void;
  onError: (e: unknown) => void;
  /** false while the browser tab is hidden. */
  visible: () => boolean;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
};
export type Ticker = { wake: () => void; stop: () => void };

/** Calls `tick` one at a time, the next one TICK_GAP_MS after the last answer, for as long as the answer says work is going on. Sleeps while hidden; `wake` continues. */
export function startTicker<V extends { activity: unknown } = ProjectView>(deps: TickerDeps<V>): Ticker {
  let stopped = false;
  let busy = false;
  let timer: unknown = null;
  const plan = (ms: number) => {
    if (stopped) return;
    if (timer !== null) deps.clearTimer(timer);
    timer = deps.setTimer(() => { timer = null; void step(); }, ms);
  };
  const step = async () => {
    if (stopped || busy || !deps.visible()) return;
    busy = true;
    let again = TICK_GAP_MS;
    try {
      const v = await deps.tick();
      if (stopped) return;
      deps.onView(v);
      if (!v.activity) again = -1;
    } catch (e) {
      if (stopped) return;
      deps.onError(e);
      again = e instanceof ApiError && e.status >= 400 && e.status < 500 ? -1 : TICK_RETRY_MS;
    } finally {
      busy = false;
    }
    if (again >= 0) plan(again);
  };
  plan(TICK_GAP_MS);
  return {
    wake: () => { if (!stopped && !busy && timer === null) plan(0); },
    stop: () => { stopped = true; if (timer !== null) deps.clearTimer(timer); timer = null; },
  };
}

const SERVER_ACTIONS: Record<string, ProjectAction> = { read: "read", check: "check", run: "runs", runs: "runs", stop: "stop", sign: "sign", final: "final", clear: "clear" };
export const isServerAction = (action: string): boolean => action in SERVER_ACTIONS;

export type ProjectState = {
  view: ProjectView | null;
  loading: boolean;
  /** Why the project could not be loaded; the screen offers a retry. */
  error: string | null;
  /** The module's SQL has not run yet. */
  needsUpdate: boolean;
  /** The last action that failed, or a tick that could not reach the server. */
  problem: string | null;
  /** The server action going on right now, if any. */
  busy: string | null;
  reload: () => Promise<void>;
  setView: (v: ProjectView) => void;
  /** read, check, run, stop, sign, final, clear: sent to the server. True when it worked. Anything else: false, the screen handles it. */
  act: (action: string) => Promise<boolean>;
  clearProblem: () => void;
};

export function useProject(id: string): ProjectState {
  const [view, setViewState] = useState<ProjectView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [update, setUpdate] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const alive = useRef(true);
  const busyRef = useRef(false);

  const setView = useCallback((v: ProjectView) => { if (alive.current) setViewState(v); }, []);

  const reload = useCallback(async () => {
    try {
      const v = await api.project(id);
      if (!alive.current) return;
      setViewState(v);
      setError(null);
      setUpdate(false);
    } catch (e) {
      if (!alive.current) return;
      setUpdate(needsUpdate(e));
      setError(errorText(e));
    } finally {
      if (alive.current) setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    alive.current = true;
    setLoading(true);
    void reload();
    return () => { alive.current = false; };
  }, [reload]);

  const active = !!view?.activity;
  useEffect(() => {
    if (!active) return;
    const ticker = startTicker({
      tick: () => api.tick(id),
      onView: (v) => { setViewState(v); setProblem(null); },
      onError: (e) => setProblem(errorText(e)),
      visible: () => typeof document === "undefined" || document.visibilityState !== "hidden",
      setTimer: (fn, ms) => window.setTimeout(fn, ms),
      clearTimer: (h) => window.clearTimeout(h as number),
    });
    const onVisible = () => { if (document.visibilityState !== "hidden") ticker.wake(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { document.removeEventListener("visibilitychange", onVisible); ticker.stop(); };
  }, [active, id]);

  const act = useCallback(async (action: string): Promise<boolean> => {
    const name = SERVER_ACTIONS[action];
    if (!name || busyRef.current) return false;
    busyRef.current = true;
    setBusy(action);
    setProblem(null);
    try {
      const v = await api.action(id, name);
      if (alive.current) setViewState(v);
      return true;
    } catch (e) {
      if (alive.current) setProblem(errorText(e));
      return false;
    } finally {
      busyRef.current = false;
      if (alive.current) setBusy(null);
    }
  }, [id]);

  const clearProblem = useCallback(() => setProblem(null), []);
  return { view, loading, error, needsUpdate: update, problem, busy, reload, setView, act, clearProblem };
}
