import type {
  AccessMode, BridgePack, Canonical, CompanyMap, ListId, LoadPoll, LoadRecord, Metric, ObjectId, OnlineClient, OnlinePack, ProjectRow, Scalar, SourceCompany, SourceRow,
  SourceType, Store, SystemRow, TargetAdapter, TargetType, Totals,
} from "../contract";
import { OnlineError } from "../contract";
import { OBJECTS } from "../model/objects";
import { sum } from "../engine/decimal";
import { memoryStore } from "../store/memory";
import type { RunnerDeps } from "./deps";
import { acceptRows, nextBridgeJob } from "./bridgeRows";
import { tick } from "./tick";

// Test doubles for the runner: an old system behind a fake bridge pack and a fake online pack, a new system behind a fake adapter,
// and a store that can "die" in the middle of a step. Nothing here is used by the product.

export type OldSystem = { companies: SourceCompany[]; currencies?: Record<string, string>; rows: Partial<Record<ObjectId, Record<string, SourceRow[]>>> };

export const COLUMNS: Partial<Record<ObjectId, Record<string, string>>> = {
  customer_groups: { code: "CUSTGROUP", name: "NAME" },
  customers: { number: "ACCOUNTNUM", name: "NAME", group: "CUSTGROUP", currency: "CURRENCY", payment_terms: "PAYMTERMID" },
  sales_orders: { number: "SALESID", party: "CUSTACCOUNT", order_date: "CREATED" },
  sales_order_lines: { order: "SALESID", line: "LINENUM", description: "NAME", quantity: "QTY", price: "PRICE" },
  customer_invoices: { number: "INVOICE", party: "ACCOUNTNUM", date: "TRANSDATE", currency: "CURRENCY", amount: "AMOUNTCUR", amount_lcy: "AMOUNTMST" },
};
const columnsOf = (object: ObjectId): Record<string, string | null> => COLUMNS[object] ?? {};
const rowsOf = (old: OldSystem, object: ObjectId, company: string): SourceRow[] => old.rows[object]?.[company] ?? [];
const METRIC_ROWS: Partial<Record<Metric, { object: ObjectId; column: string }>> = { customers: { object: "customer_invoices", column: "AMOUNTMST" } };
function controlTotal(old: OldSystem, metric: Metric, company: string): number | null {
  const m = METRIC_ROWS[metric];
  return m ? sum(rowsOf(old, m.object, company).map((r) => (typeof r[m.column] === "number" ? (r[m.column] as number) : null))) : null;
}

/** The "SQL" is a small text the fake bridge understands; `none` lists object:company pairs the old system has no table for. */
export function fakeBridgePack(none: string[] = []): BridgePack {
  return {
    id: "ax2012", companiesSql: "companies", schemaSql: "schema", columns: columnsOf,
    currencySql: (ctx) => `currency ${ctx.company}`,
    sql: (object, ctx) => (none.includes(`${object}:${ctx.company}`) ? null : `read ${object} ${ctx.company}`),
    totalSql: (metric, ctx) => (METRIC_ROWS[metric] && !none.includes(`total:${metric}:${ctx.company}`) ? `total ${metric} ${ctx.company}` : null),
  };
}

export function runFakeSql(old: OldSystem, sql: string): { columns: string[]; rows: Scalar[][] } {
  const [verb, a, b] = sql.split(" ");
  if (verb === "companies") return { columns: ["CODE", "NAME", "CURRENCY"], rows: old.companies.map((c) => [c.code, c.name, c.currency]) };
  if (verb === "schema") {
    return { columns: ["table_name", "column_name"], rows: Object.entries(COLUMNS).flatMap(([object, cols]) => Object.values(cols ?? {}).map((c): Scalar[] => [object, c])) };
  }
  if (verb === "currency") return { columns: ["currency"], rows: old.currencies?.[a] ? [[old.currencies[a]]] : [] };
  if (verb === "total") return { columns: ["amount"], rows: [[controlTotal(old, a as Metric, b)]] };
  const rows = rowsOf(old, a as ObjectId, b);
  const columns = Object.values(columnsOf(a as ObjectId)).filter((c): c is string => !!c);
  return { columns, rows: rows.map((r) => columns.map((c) => r[c] ?? null)) };
}

export type OnlineOptions = { page: number; waits: number; fail: OnlineError[]; ownTotals?: Metric[] };
/** Pages of `page` rows with the offset as cursor; `waits` answers "not ready yet" first; `fail` errors are thrown one per read. */
export function fakeOnlinePack(old: OldSystem, o: OnlineOptions): OnlinePack {
  return {
    id: "bc", columns: columnsOf, ownTotals: o.ownTotals ?? ["customers"],
    companies: async () => old.companies,
    read: async (_client, object, ctx) => {
      const e = o.fail.shift();
      if (e) throw e;
      const at = !ctx.cursor ? 0 : ctx.cursor.startsWith("{") ? (JSON.parse(ctx.cursor) as { at: number }).at : Number(ctx.cursor);
      if (o.waits > 0) {
        o.waits -= 1;
        return { rows: [], next: JSON.stringify({ wait: true, at }) };
      }
      const all = rowsOf(old, object, ctx.company);
      return { rows: all.slice(at, at + o.page), next: at + o.page < all.length ? String(at + o.page) : null };
    },
    total: async (_client, metric, ctx) => {
      if (!(o.ownTotals ?? ["customers"]).includes(metric)) throw new Error("This total is not read separately");
      return controlTotal(old, metric, ctx.company);
    },
  };
}

export type NewSystem = {
  companies: string[]; ensured: number;
  /** object|company|key -> data. */
  records: Map<string, Canonical>;
  journal: { tag: string; company: string; key: string; amount: number }[];
  starts: { object: ObjectId; company: string; keys: string[]; tag: string }[];
  tickets: Map<string, { polls: number; errors: { key: string; message: string }[]; mark: string }>;
  lists: Partial<Record<ListId, string[]>>;
  /** Keys the new system refuses. */
  refuse: Map<string, string>;
  /** Errors thrown by the next calls of start, before anything is stored. */
  throttle: OnlineError[];
  /** The next start stores the batch and then loses its answer. */
  loseAnswer: number;
  /** A poll says "running" this many times first. */
  slow: number;
};
export const newSystem = (lists: Partial<Record<ListId, string[]>> = {}): NewSystem => ({
  companies: [], ensured: 0, records: new Map(), journal: [], starts: [], tickets: new Map(), lists, refuse: new Map(), throttle: [], loseAnswer: 0, slow: 1,
});

const JOURNALS: ReadonlySet<ObjectId> = new Set<ObjectId>(["customer_invoices"]);

export function fakeTarget(type: TargetType, systems: Record<string, NewSystem>, opts: { batch?: number; finder?: boolean } = {}): TargetAdapter {
  const sys = (client: OnlineClient): NewSystem => systems[client.base];
  const mark = (p: { object: ObjectId; company: string; tag: string; keys: string[] }): string => [p.tag, p.object, p.company, ...p.keys].join("|");
  const adapter: TargetAdapter = {
    type, batch: opts.batch ?? 2,
    supports: () => true,
    fieldName: (_object, field) => field,
    test: async (client) => ({ ok: true, companies: sys(client).companies.map((code) => ({ code, name: code, currency: null })) }),
    listValues: async (client, list) => (sys(client).lists[list] ?? []).map((value) => ({ value, label: value })),
    ensureCompany: async (client, company: CompanyMap) => {
      const s = sys(client);
      s.ensured += 1;
      if (s.companies.includes(company.new_code)) return { created: false };
      s.companies.push(company.new_code);
      return { created: true };
    },
    start: async (client, p) => {
      const s = sys(client);
      const e = s.throttle.shift();
      if (e) throw e;
      if (!s.companies.includes(p.company)) throw new OnlineError(`Company ${p.company} does not exist`, 400);
      const keys = p.records.map((r: LoadRecord) => r.key);
      s.starts.push({ object: p.object, company: p.company, keys, tag: p.tag });
      const errors: { key: string; message: string }[] = [];
      for (const r of p.records) {
        const no = s.refuse.get(r.key);
        if (no) errors.push({ key: r.key, message: no });
        else if (JOURNALS.has(p.object)) s.journal.push({ tag: p.tag, company: p.company, key: r.key, amount: Number(r.data.amount_lcy ?? 0) });
        else s.records.set([p.object, p.company, r.key].join("|"), r.data);
      }
      const ticket = `ticket-${s.tickets.size + 1}`;
      s.tickets.set(ticket, { polls: 0, errors, mark: mark({ ...p, keys }) });
      if (s.loseAnswer > 0) {
        s.loseAnswer -= 1;
        throw new OnlineError("The answer was lost", 504, true);
      }
      return { ticket };
    },
    poll: async (client, ticket): Promise<LoadPoll> => {
      const s = sys(client);
      const t = s.tickets.get(ticket);
      if (!t) throw new OnlineError("Unknown ticket", 404);
      t.polls += 1;
      return t.polls <= s.slow ? { status: "running", ticket } : { status: "done", errors: t.errors };
    },
    totals: async (client, company, tag): Promise<Totals> => ({ customers: sum(sys(client).journal.filter((j) => j.tag === tag && j.company === company).map((j) => j.amount)) }),
  };
  if (!opts.finder) return adapter;
  return Object.assign(adapter, {
    findTicket: async (client: OnlineClient, p: { object: ObjectId; company: string; tag: string; keys: string[] }) => {
      for (const [ticket, t] of sys(client).tickets) if (t.mark === mark(p)) return { ticket };
      return null;
    },
  });
}

const DEAD = "the process died";
export const died = (e: unknown): boolean => e instanceof Error && e.message === DEAD;

export type Harness = {
  store: Store; deps: RunnerDeps; projectId: string; old: OldSystem; test: NewSystem; live: NewSystem;
  clock: { ms: number };
  /** Asked before every finishJob; true kills the process there: the work of the step is done, its state is not saved. */
  kill: { when: (() => boolean) | null; dead: boolean; count: number };
  project(): Promise<ProjectRow>;
  /** One round of the fake bridge program: ask for a job, run it, send the rows in small chunks (the first chunk twice). False: no job. */
  bridge(): Promise<boolean>;
  /** Ticks and bridge rounds until nothing is left to do, moving the clock when everything waits. A death is followed by a restart after the lease. */
  drive(until?: () => boolean): Promise<void>;
};

export async function harness(p: {
  source: SourceType; target: TargetType; access: AccessMode; include: ObjectId[]; old: OldSystem; kind?: ProjectRow["kind"]; options?: ProjectRow["options"];
  online?: OnlineOptions; none?: string[]; batch?: number; finder?: boolean; testLists?: Partial<Record<ListId, string[]>>;
}): Promise<Harness> {
  const clock = { ms: Date.parse("2026-12-16T22:00:00.000Z") };
  const now = (): Date => new Date(clock.ms);
  const kill: Harness["kill"] = { when: null, dead: false, count: 0 };
  const real = memoryStore("tenant-1", { now });
  const store = new Proxy(real, {
    get(target, prop, receiver) {
      const value: unknown = Reflect.get(target, prop, receiver);
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => {
        if (prop === "finishJob") {
          kill.count += 1;
          if (kill.when?.()) kill.dead = true;
        }
        if (kill.dead) return Promise.reject(new Error(DEAD));
        return (value as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  }) as Store;

  const test = newSystem(p.testLists);
  const live = newSystem();
  const systems: Record<string, NewSystem> = { "https://test": test, "https://live": live };
  const project = await store.createProject({ name: "Move", kind: p.kind ?? "full", source_type: p.source, target_type: p.target, access: p.access, options: p.options ?? {}, created_by: null, cutover: "2026-12-31" });
  for (const o of OBJECTS) await store.saveObject(project.id, o.id, { included: p.include.includes(o.id) });
  await store.saveSystem(project.id, "target_test", { product: p.target, config: { url: "https://test" }, status: "ok" });
  await store.saveSystem(project.id, "target_live", { product: p.target, config: { url: "https://live" }, status: "ok" });
  if (p.access === "online") await store.saveSystem(project.id, "source", { product: p.source, config: { url: "https://old" }, status: "ok" });
  if (p.access === "bridge") await store.createBridge(project.id, "hash");

  const client = async (system: SystemRow): Promise<OnlineClient> => {
    const no = async (): Promise<never> => {
      throw new Error("The fakes never call the client");
    };
    return { product: "fo", base: system.config.url ?? "", get: no, post: no, patch: no, putBytes: no, getBytes: no };
  };
  const deps: RunnerDeps = {
    store, now, client,
    bridgePacks: p.access === "bridge" ? { [p.source]: fakeBridgePack(p.none) } : {},
    onlinePacks: p.access === "online" ? { [p.source]: fakeOnlinePack(p.old, p.online ?? { page: 2, waits: 0, fail: [] }) } : {},
    targets: { fo: fakeTarget("fo", systems, p), bc: fakeTarget("bc", systems, p) },
  };

  const h: Harness = {
    store, deps, projectId: project.id, old: p.old, test, live, clock, kill,
    project: async () => {
      const row = await real.project(project.id);
      if (!row) throw new Error("no project");
      return row;
    },
    bridge: async () => {
      if (p.access !== "bridge") return false;
      const next = await nextBridgeJob(deps, await h.project());
      if (!next.job) return false;
      const { columns, rows } = runFakeSql(p.old, next.job.sql);
      const size = 2;
      const chunks = Math.max(1, Math.ceil(rows.length / size));
      for (let i = 0; i < chunks; i += 1) {
        const body = { job: next.job.id, seq: i + 1, columns, rows: rows.slice(i * size, (i + 1) * size), done: i === chunks - 1 };
        await acceptRows(deps, await h.project(), body);
        if (i === 0) await acceptRows(deps, await h.project(), body);
      }
      return true;
    },
    drive: async (until) => {
      for (let i = 0; i < 5000; i += 1) {
        if (until?.()) return;
        try {
          const a = await tick(deps, project.id, 60_000);
          const b = await h.bridge();
          if (a.worked || b) continue;
        } catch (e) {
          if (!died(e)) throw e;
          kill.dead = false;
          kill.when = null;
          clock.ms += 301_000;
          continue;
        }
        if (!(await real.jobs(project.id, { status: ["queued", "leased"] })).length) return;
        clock.ms += 5000;
      }
      throw new Error("The work did not come to an end");
    },
  };
  return h;
}
