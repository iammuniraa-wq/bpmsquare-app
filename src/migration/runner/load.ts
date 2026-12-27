import type { FieldRule, JobRow, LoadPoll, LoadRecord, Metric, ObjectId, Problem, RecordRow, RunRow, TargetAdapter } from "../contract";
import { METRICS } from "../contract";
import { compareTotals } from "../engine/totals";
import { sum } from "../engine/decimal";
import { MODULES } from "../modules/defs";
import type { PushState } from "../modules/types";
import { pushKey, savePush } from "./pushes";
import type { RState, StepResult, Tick } from "./util";
import { KEY_PAGE, LEASE_S, POLL_WAIT_MS, StepError, clientFor, cut, ensureFields, isoAfter, newCompanies, saveCounts, targetRole } from "./util";

// One run into the new system: the companies, the records batch by batch, the totals read back, the result.

const HEADER: Partial<Record<ObjectId, ObjectId>> = { sales_order_lines: "sales_orders", purchase_order_lines: "purchase_orders" };
const ORDER_NOT_LOADED = "The order was not loaded";
const LOADABLE = ["ready", "loaded", "failed"] as const;

const failure = (message: string): Problem[] => [{ code: "load_failed", field: null, message: cut(message || "The new system refused this record") }];

function need(run: RunRow | null): RunRow {
  if (!run) throw new StepError("This job belongs to no run", "plan");
  return run;
}

export async function companyStep(t: Tick, job: JobRow, run: RunRow | null): Promise<StepResult> {
  const { create } = newCompanies(await t.store.companies(t.project.id));
  const company = create.find((c) => c.new_code === job.company);
  // The companies changed since the plan was made: nothing to make sure of under this code any more.
  if (!company) return { done: true };
  await t.deps.targets[t.project.target_type].ensureCompany(await clientFor(t, targetRole(need(run))), company);
  return { done: true };
}

/** New numbers of the orders of this company that are not in the new system: they failed, or they wait. */
async function ordersNotLoaded(t: Tick, job: JobRow, header: ObjectId, company: string): Promise<Set<string>> {
  const cached = t.orders.get(job.id);
  if (cached) return cached;
  const out = new Set<string>();
  let after: string | null = null;
  for (;;) {
    const page: RecordRow[] = await t.store.records(t.project.id, { object: header, new_company: company, states: ["failed", "waiting"], after, limit: KEY_PAGE });
    for (const r of page) if (r.new_key !== null) out.add(r.new_key);
    if (page.length < KEY_PAGE) break;
    after = page[page.length - 1].id;
  }
  t.orders.set(job.id, out);
  return out;
}

/** Writes down what the new system said about one batch. Writing it twice writes the same. */
async function settle(t: Tick, run: RunRow, ids: readonly string[], poll: Exclude<LoadPoll, { status: "running" }>): Promise<number> {
  const records = await t.store.recordsByIds(t.project.id, [...ids]);
  const errors = new Map<string, string>();
  if (poll.status === "done") for (const e of poll.errors) if (!errors.has(e.key)) errors.set(e.key, e.message);
  let loaded = 0;
  await t.store.updateRecords(t.project.id, records.map((r) => {
    const message = poll.status === "failed" ? poll.message : r.new_key !== null ? errors.get(r.new_key) : undefined;
    if (message !== undefined) return { id: r.id, state: "failed" as const, problems: failure(message) };
    loaded += 1;
    return { id: r.id, state: "loaded" as const, problems: [], loaded_run: run.id, ...(run.kind === "final" ? { live_run: run.id } : {}) };
  }));
  return loaded;
}

function toLoad(r: RecordRow): LoadRecord | null {
  return r.new_key !== null && r.data !== null ? { id: r.id, key: r.new_key, data: r.data } : null;
}

const accountKey = (v: string): string => v.trim().toLowerCase();

/** Ledger balances of a control account are marked: its open invoices, bank and stock journals post the same amount. */
function marked(t: Tick, object: ObjectId, rows: readonly RecordRow[]): LoadRecord[] {
  const control = new Set((object === "ledger_balances" ? t.project.options.control_accounts ?? [] : []).map(accountKey));
  return rows.flatMap((r) => {
    const record = toLoad(r);
    if (!record) return [];
    return control.has(accountKey(r.old_key.split("|")[0])) ? [{ ...record, control: true }] : [record];
  });
}

/**
 * The records of one object and one new company, a batch at a time. The order of a batch is: note which records go (ids), send them, note the ticket,
 * ask until the new system is done, write the result, move the cursor. Each note is saved before the next thing happens, so whatever is cut off,
 * the job knows where it was: with a ticket it asks; with ids and no ticket the answer of the new system was lost, and the same batch goes again.
 */
export async function loadStep(t: Tick, job: JobRow, run: RunRow | null): Promise<StepResult> {
  const r = need(run);
  const object = job.object;
  const company = job.company;
  if (!object || !company) throw new StepError("A load has no object or company", "plan");
  const pid = t.project.id;
  const adapter: TargetAdapter = t.deps.targets[t.project.target_type];
  const client = await clientFor(t, targetRole(r));
  const state: RState = job.state;
  const cursor = state.cursor ?? null;
  const rows = state.rows ?? 0;
  // Set on a job that only finishes a batch of an earlier final load (planRun), under the tag it was sent with.
  const own = state.tag ? { tag: state.tag } : {};

  if (state.ticket) {
    const poll = await adapter.poll(client, state.ticket);
    if (poll.status === "running") return { done: false, state: { cursor, rows, ids: state.ids, ticket: poll.ticket || state.ticket, ...own }, waitMs: POLL_WAIT_MS };
    const ids = state.ids ?? [];
    const loaded = await settle(t, r, ids, poll);
    if (state.tag) return { done: true, state: { cursor, rows: rows + loaded, settled: ids } };
    return { done: false, state: { cursor: ids.length ? ids[ids.length - 1] : cursor, rows: rows + loaded } };
  }

  let batch: RecordRow[];
  if (state.ids?.length) {
    batch = (await t.store.recordsByIds(pid, state.ids)).filter((x) => r.kind !== "final" || !x.live_run);
    if (!batch.length) return state.tag ? { done: true, state: { cursor, rows, settled: state.ids } } : { done: false, state: { cursor, rows } };
    const keys = batch.flatMap((x) => (x.new_key !== null ? [x.new_key] : []));
    const found = adapter.findTicket ? await adapter.findTicket(client, { object, company, tag: state.tag ?? r.tag, keys }) : null;
    if (found) return { done: false, state: { cursor, rows, ids: state.ids, ticket: found.ticket, ...own } };
  } else {
    const page = await t.store.records(pid, { object, new_company: company, states: [...LOADABLE], after: cursor, limit: Math.max(1, adapter.batch) });
    if (!page.length) {
      await saveCounts(t.store, pid, object);
      await noteObject(t, r, object, company);
      return { done: true, state: { cursor, rows } };
    }
    // What an earlier final load put into the live system is not sent there again.
    const live = r.kind === "final" ? page.filter((x) => x.live_run) : [];
    if (live.length) await t.store.updateRecords(pid, live.map((x) => ({ id: x.id, state: "loaded" as const, problems: [] })));
    const todo = live.length ? page.filter((x) => !x.live_run) : page;
    const header = HEADER[object];
    const orphans = header ? await ordersNotLoaded(t, job, header, company) : null;
    const left = todo.filter((x) => orphans?.has(String(x.data?.order ?? "")) || toLoad(x) === null);
    if (left.length) {
      await t.store.updateRecords(pid, left.map((x) => ({ id: x.id, state: "failed" as const, problems: failure(toLoad(x) === null ? "The record was not checked" : ORDER_NOT_LOADED) })));
    }
    const gone = new Set(left.map((x) => x.id));
    batch = todo.filter((x) => !gone.has(x.id));
    if (!batch.length) return { done: false, state: { cursor: page[page.length - 1].id, rows } };
    // Saved before anything is sent: if the answer never arrives, the job still knows which records it was.
    const noted: RState = { cursor, rows, ids: batch.map((x) => x.id), ...(state.cut ? { cut: state.cut } : {}) };
    await t.store.finishJob(job.id, { status: "leased", state: noted, not_before: isoAfter(t.deps, LEASE_S * 1000) });
    // Stop may have been pressed while this step prepared the batch; nothing more goes out then.
    if (!(await t.store.runs(pid)).some((x) => x.id === r.id && x.status === "running")) return { done: false, state: noted };
  }

  const records = marked(t, object, batch);
  const ids = batch.map((x) => x.id);
  const fields: FieldRule[] = await ensureFields(t, object);
  // Without a cut-over date the whole run posts on the day it started.
  const cutover = t.project.cutover ?? r.started_at.slice(0, 10);
  const { ticket } = await adapter.start(client, { object, company, records, tag: state.tag ?? r.tag, extra: fields.filter((f) => f.field.startsWith("x:")), cutover });
  return { done: false, state: { cursor, rows, ids, ticket, ...own } };
}

/**
 * The building reads "loaded" for an object in one company from what its load wrote down here, not from the record counts, which do not say which company or which
 * system. Done when no record of this company is left to send; the live system has its own key.
 */
async function noteObject(t: Tick, run: RunRow, object: ObjectId, company: string): Promise<void> {
  const modules = t.deps.modules;
  if (!modules) return;
  const left = await t.store.records(t.project.id, { object, new_company: company, states: ["read", "ready", "waiting", "failed"], limit: 1 });
  const at = t.deps.now().toISOString();
  const system = run.kind === "final" ? "live" : "test";
  const some = await t.store.records(t.project.id, { object, new_company: company, states: ["loaded"], limit: 1 });
  // A company with no record of the object has nothing loaded of it.
  const ok = left.length === 0 && some.length > 0;
  const push: PushState = { ticket: null, company, at, state: ok ? "done" : "failed", system, read_back_at: ok ? at : null, message: ok ? null : "Some records were not loaded" };
  for (const def of MODULES) for (const s of def.steps) if (s.kind === "object" && s.object === object) await savePush(modules, t.project.id, def.id, s.id, pushKey(company, system), push);
}

/** Old and new for one new company: the old side from the control totals, the new side read back from the new system by the run's tag. */
export async function totalsStep(t: Tick, job: JobRow, run: RunRow | null): Promise<StepResult> {
  const r = need(run);
  const company = job.company;
  if (!company) throw new StepError("Totals have no company", "plan");
  const pid = t.project.id;
  const adapter = t.deps.targets[t.project.target_type];
  const client = await clientFor(t, targetRole(r));
  const back = await adapter.totals(client, company, r.tag);
  // A second final load sends only what was left, so the live system holds the sum of every final run.
  if (r.kind === "final") {
    for (const earlier of (await t.store.runs(pid)).filter((x) => x.kind === "final" && x.id !== r.id)) {
      const more = await adapter.totals(client, company, earlier.tag);
      for (const m of METRICS) {
        const a: Metric = m;
        if (typeof back[a] === "number" && typeof more[a] === "number") back[a] = sum([back[a], more[a]]);
      }
    }
  }
  const lines = compareTotals({
    companies: await t.store.companies(pid),
    included: new Set((await t.store.objects(pid)).filter((o) => o.included).map((o) => o.object)),
    byHand: adapter.unreadable,
    control: await t.store.totals(pid, null),
    loaded: METRICS.flatMap((m) => (typeof back[m] === "number" ? [{ metric: m, company, new_amount: back[m] as number }] : [])),
  }).filter((l) => l.company.toUpperCase() === company.toUpperCase());
  if (lines.length) await t.store.saveTotals(pid, r.id, lines.map((l) => ({ metric: l.metric, company: l.company, old_amount: l.old_amount, new_amount: l.new_amount })));
  return { done: true };
}

/** Everything that moves and is not loaded counts as not loaded: failed, waiting, or never reached. */
/** A building run counts only what it loaded: the objects that had a load job in it. Entity items are counted by their own pushes. */
async function objectsOfRun(t: Tick, run: RunRow): Promise<Set<string>> {
  return new Set((await t.store.jobs(t.project.id)).filter((j) => j.run_id === run.id && j.kind === "load" && j.object).map((j) => j.object as string));
}

export async function runCounts(t: Tick, only: Set<string> | null = null): Promise<{ loaded: number; missing: number }> {
  let loaded = 0;
  let missing = 0;
  for (const o of await t.store.objects(t.project.id)) {
    if (!o.included || (only && !only.has(o.object))) continue;
    const c = await saveCounts(t.store, t.project.id, o.object);
    loaded += c.loaded;
    missing += c.failed + c.waiting + c.ready + c.read;
  }
  return { loaded, missing };
}

/** The old final load is one run for everything. A building load is one run per company: the migration is live when each company of it has had its final run. */
async function everyCompanyLive(t: Tick, job: JobRow): Promise<boolean> {
  if (!job.company) return true;
  const wanted = (t.project.options.copy_targets ?? []).map((c) => c.code);
  if (wanted.length < 2) return true;
  const runs = new Map((await t.store.runs(t.project.id)).map((x) => [x.id, x]));
  const done = new Set((await t.store.jobs(t.project.id)).filter((j) => j.kind === "finish" && j.company && runs.get(j.run_id ?? "")?.kind === "final" && runs.get(j.run_id ?? "")?.status === "done").map((j) => j.company));
  return wanted.every((c) => done.has(c));
}

export async function finishStep(t: Tick, job: JobRow, run: RunRow | null): Promise<StepResult> {
  const r = need(run);
  const { loaded, missing } = await runCounts(t, job.company ? await objectsOfRun(t, r) : null);
  await t.store.updateRun(r.id, {
    status: missing === 0 ? "done" : "gaps", finished_at: t.deps.now().toISOString(), loaded, failed: missing,
    message: missing === 0 ? null : missing === 1 ? "1 record was not loaded" : `${missing.toLocaleString("en-US")} records were not loaded`,
  });
  // With gaps the migration stays signed off, so another final load can send what is missing.
  if (r.kind === "final" && missing === 0 && t.project.stage === "signed_off" && (await everyCompanyLive(t, job))) {
    await t.store.updateProject(t.project.id, { stage: "live" });
    t.project = { ...t.project, stage: "live" };
  }
  return { done: true };
}
