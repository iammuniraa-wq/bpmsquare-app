import type {
  CompanyMap, DimOrder, FieldRule, JobRow, JobState, ListId, Metric, ObjectId, OnlineClient, ProjectRow, RecordState, RunRow, Store, SystemRole,
} from "../contract";
import { METRICS, OnlineError } from "../contract";
import { OBJECT_BY_ID } from "../model/objects";
import { defaultFields, planCompanies } from "../engine/check";
import { METRIC_OBJECT } from "../engine/totals";
import type { RunnerDeps } from "./deps";

/** A server job is ours for this long after a claim; a step never takes longer, so two ticks never work on the same job. After a crash the job is due again when it ends. */
export const LEASE_S = 120;
/** The bridge may need minutes before the first rows of a big SELECT arrive; every chunk renews it. */
export const BRIDGE_LEASE_S = 300;
export const BRIDGE_CHUNK = 2000;
export const CHECK_PAGE = 500;
export const KEY_PAGE = 2000;
export const WRITE_PAGE = 500;
export const POLL_WAIT_MS = 3000;
export const RETRY_BASE_MS = 15_000;
export const MAX_TRIES = 6;
/** A server step cut off this often in a row (its call ended before it saved) is given up. */
export const MAX_CUTS = 3;
export const CUT_LINE = `The step did not finish within the server's time limit ${MAX_CUTS} times in a row.`;
/** Seconds to wait after a 429 that names no time (docs/design/migration-2050.md 5.3). */
export const DEFAULT_WAIT_S = 30;
/** No new step is started with less than this left of the budget. */
export const RESERVE_MS = 10_000;

/**
 * JobState plus what only the runner reads. `tries`: failed attempts in a row (the store's `attempts` counts every claim, and a long job is claimed many times).
 * `settled`: records of an earlier final load's batch this job has had its answer for, so older jobs naming them no longer count. `handed`: how often the bridge program was given this job. `waiting_since`: since when an online read waits for the old system's export. `after`: the job whose end planned this one, so a step that runs twice plans once. `full`/`reset`: a check of every object counts how often each value is used, from zero.
 */
export type RState = JobState & {
  settled?: string[]; tries?: number; after?: string; full?: boolean; reset?: boolean; waiting_since?: string; handed?: number; tag?: string;
  /** evidence and item jobs: the item ("ar", "mop"), where the job is, and which company a single-company reading is for. */
  module?: string; step?: string; phase?: string; company?: string;
  /** evidence jobs of a by-hand item: its id. */
  item?: string;
  /** The evidence job that reads who the connection writes as and in which company (modules/context.ts). */
  context?: true;
  /** The context job: what D365 answered so far, by request, so the next step goes on from there. `{ s }` is a refusal's status. */
  answers?: Record<string, unknown | { s: number }>;
  /** evidence jobs: which of the entity's names is tried now. */
  alt?: number;
  /** item jobs: the keys still to send, in order, and how many are done. */
  todo?: { insert: string[]; update: string[] }; done?: number; sent?: number; already?: number; updated?: number; refused?: { key: string; status: number; message: string; kind?: string }[]; refused_count?: number;
  total?: number; found?: string[]; dropped?: string[];
};

/** A step failed in a way that trying again cannot mend. */
export class StepError extends Error {
  constructor(message: string, readonly code = "step") {
    super(message);
    this.name = "StepError";
  }
}

export type StepResult = { done: true; state?: RState } | { done: false; state: RState; waitMs?: number };

/** What one tick (or one bridge call) keeps in memory. Never kept between calls: the next one may run in another process. */
export type Tick = {
  deps: RunnerDeps; store: Store; project: ProjectRow;
  clients: Map<SystemRole, Promise<OnlineClient>>;
  /** Codes of the new system per list, as the check needs them; read once per tick. */
  existing: Map<string, ReadonlySet<string>> | null;
  /** Numbers taken by the records a check job has passed, valid at exactly this cursor. */
  taken: { job: string; cursor: string; map: Map<string, string> } | null;
  /** Set-up codes our own runs loaded into the system a check job looks at, in capitals. */
  ours: { job: string; codes: Set<string> } | null;
  /** The set-up codes read from the old system, in capitals, per list a check job looks values up in. */
  read: { job: string; lists: Map<ListId, ReadonlySet<string>> } | null;
  /** Orders that did not load, per load job of their lines. */
  orders: Map<string, Set<string>>;
  /** The new system's default dimension order, read once per tick; undefined until asked. */
  dimOrder?: DimOrder | null;
};

export const newTick = (deps: RunnerDeps, project: ProjectRow): Tick => ({ deps, store: deps.store, project, clients: new Map(), existing: null, taken: null, ours: null, read: null, orders: new Map() });

export const cut = (text: string, max = 300): string => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
export const errorText = (e: unknown): string => cut(e instanceof Error ? e.message || e.name : String(e));
export const isoAfter = (deps: Pick<RunnerDeps, "now">, ms: number): string => new Date(deps.now().getTime() + ms).toISOString();

/** 429, 5xx and network trouble pass; so does an error we cannot name (a database hiccup), because giving up a final load for it would be worse than waiting. */
export function retryable(e: unknown): boolean {
  if (e instanceof StepError) return false;
  if (e instanceof OnlineError) return e.retryable || e.status === 429 || e.status >= 500;
  return true;
}
export const refused = (e: unknown): boolean => e instanceof OnlineError && (e.status === 401 || e.status === 403);

export const metricsOf = (object: ObjectId): Metric[] => METRICS.filter((m) => METRIC_OBJECT[m] === object);
export const targetRole = (run: Pick<RunRow, "kind"> | null): SystemRole => (run?.kind === "final" ? "target_live" : "target_test");

const ROLE_WORDS: Record<SystemRole, string> = { source: "old system", target_test: "new test system", target_live: "new live system" };

export function clientFor(t: Tick, role: SystemRole): Promise<OnlineClient> {
  const cached = t.clients.get(role);
  if (cached) return cached;
  const made = (async () => {
    const system = (await t.store.systems(t.project.id)).find((s) => s.role === role);
    if (!system) throw new StepError(`The ${ROLE_WORDS[role]} is not connected`, "not_connected");
    return t.deps.client(system);
  })();
  t.clients.set(role, made);
  made.catch(() => t.clients.delete(role));
  return made;
}

const plainCompany = (c: CompanyMap): CompanyMap => ({
  old_code: c.old_code, old_name: c.old_name, old_currency: c.old_currency, mode: c.mode, new_code: c.new_code, new_name: c.new_name, new_currency: c.new_currency,
  key_prefix: c.key_prefix, restart_numbers: c.restart_numbers,
});

/**
 * The companies of the new system this project fills. `codes`: every new company records can carry (a merged company brings none of its own).
 * `create`: one entry per company to make sure of, described by the row that creates it.
 */
export function newCompanies(companies: readonly CompanyMap[]): { codes: string[]; create: CompanyMap[] } {
  const plan = planCompanies(companies);
  const codes: string[] = [];
  const create: CompanyMap[] = [];
  const made = new Set<string>();
  for (const c of [...companies].sort((a, b) => (a.old_code < b.old_code ? -1 : a.old_code > b.old_code ? 1 : 0))) {
    const p = plan(c.old_code);
    if (!p || p.skip || p.problem || !p.new_code) continue;
    if (!codes.includes(p.new_code)) codes.push(p.new_code);
    if ((c.mode === "as_is" || c.mode === "change") && !made.has(p.new_code.toUpperCase())) {
      made.add(p.new_code.toUpperCase());
      create.push({ ...plainCompany(c), new_code: p.new_code, new_name: (c.mode === "as_is" ? c.old_name || c.new_name : c.new_name || c.old_name) || p.new_code, new_currency: p.new_currency });
    }
  }
  return { codes, create };
}

/** The rules of an object. The first time it is read they come from the old system's own columns; rules that exist are the user's and stay. */
export async function ensureFields(t: Tick, object: ObjectId): Promise<FieldRule[]> {
  const row = (await t.store.objects(t.project.id)).find((o) => o.object === object);
  if (row && row.fields.length) return row.fields;
  const pack = t.deps.bridgePacks[t.project.source_type] ?? t.deps.onlinePacks[t.project.source_type];
  const offered = pack ? pack.columns(object) : {};
  const columns: Record<string, string | null> = {};
  for (const f of OBJECT_BY_ID[object].fields) columns[f.id] = offered[f.id] ?? null;
  const fields = defaultFields(object, columns);
  await t.store.saveObject(t.project.id, object, { fields });
  return fields;
}

export async function saveCounts(store: Store, projectId: string, object: ObjectId, extra: { read_at?: string; columns?: string[] } = {}): Promise<Record<RecordState, number>> {
  const c = await store.countRecords(projectId, object);
  const total = c.read + c.ready + c.waiting + c.loaded + c.failed + c.skipped;
  await store.saveObject(projectId, object, { total, ready: c.ready, waiting: c.waiting, loaded: c.loaded, failed: c.failed, ...extra });
  return c;
}

export const blankKey = (key: string): boolean => !key.replace(/\|/g, "").trim();
export const unfinished = (j: Pick<JobRow, "status">): boolean => j.status === "queued" || j.status === "leased";
