import type { BridgeNext, BridgePack, BridgeRows, JobRow, ProjectRow, ReadContext, Scalar, SourceCompany, SourceRow, SourceSchema } from "../contract";
import { parseNumber } from "../engine/parse";
import type { RunnerDeps } from "./deps";
import { expandRead } from "./plan";
import { finishRead, noteColumns, saveCompanies, storeRows } from "./read";
import { failJob, runOf } from "./tick";
import type { RState, Tick } from "./util";
import { BRIDGE_CHUNK, BRIDGE_LEASE_S, StepError, cut, ensureFields, isoAfter, newTick, unfinished } from "./util";

// Reading through the bridge program. It asks for the next SELECT, runs it on the client's server and sends the rows back in numbered chunks.
// It may ask twice and send twice: a job handed out again starts from chunk 1 with the object emptied, and a chunk already taken is only acknowledged.

/** The bridge program drops a job it cannot deliver; the lease runs out and the job is handed out again. Not for ever. */
const MAX_HANDED = 5;
const WAIT_BUSY_S = 3;
const WAIT_IDLE_S = 20;

export type BridgeAnswer = { ok: boolean; error?: string };

function pack(t: Tick): BridgePack {
  const p = t.deps.bridgePacks[t.project.source_type];
  if (!p) throw new StepError("This old system cannot be read by the bridge program", "no_pack");
  return p;
}

async function readContext(t: Tick, company: string): Promise<ReadContext> {
  const bridge = await t.store.bridge(t.project.id);
  return { company, schema: bridge?.schema ?? {}, cutover: t.project.cutover };
}

/** The SELECT of a job, or null when the old system has nothing of the kind for this company. */
async function sqlOf(t: Tick, job: JobRow): Promise<string | null> {
  const p = pack(t);
  if (job.kind === "companies") return p.companiesSql;
  if (job.kind === "schema") return p.schemaSql;
  if (job.kind === "currency" && job.company) return p.currencySql ? p.currencySql(await readContext(t, job.company)) : null;
  if (job.kind === "read" && job.object && job.company) return p.sql(job.object, await readContext(t, job.company));
  if (job.kind === "control" && job.metric && job.company) return p.totalSql(job.metric, await readContext(t, job.company));
  throw new StepError("The bridge program cannot do this job", "plan");
}

/** The next SELECT for the bridge program, or how long to wait. Jobs the old system has no data for are closed on the way. */
export async function nextBridgeJob(deps: RunnerDeps, project: ProjectRow): Promise<BridgeNext> {
  const t = newTick(deps, project);
  if (project.stage === "cleared") return { job: null, wait: WAIT_IDLE_S };
  for (let i = 0; i < 200; i += 1) {
    const job = await deps.store.claimJob(project.id, "bridge", BRIDGE_LEASE_S);
    if (!job) break;
    try {
      if (!(await runOf(t, job)).go) continue;
      const handed = ((job.state as RState).handed ?? 0) + 1;
      if (handed > MAX_HANDED) throw new StepError(`The bridge program could not deliver the rows of this job in ${MAX_HANDED} attempts`, "bridge");
      if (job.kind === "read" && job.object && job.company) {
        await ensureFields(t, job.object);
        await deps.store.clearRaw(project.id, job.object, job.company);
      }
      const sql = await sqlOf(t, job);
      if (sql === null) {
        if (job.kind === "read" && job.object) await finishRead(t, job.object);
        await deps.store.finishJob(job.id, { status: "done", state: { rows: 0 }, message: null });
        continue;
      }
      const fresh: RState = { last_seq: 0, rows: 0, handed, ...(job.state as RState).after ? { after: (job.state as RState).after } : {} };
      await deps.store.finishJob(job.id, { status: "leased", state: fresh, not_before: isoAfter(deps, BRIDGE_LEASE_S * 1000), message: null });
      return { job: { id: job.id, sql, chunk: BRIDGE_CHUNK }, wait: 0 };
    } catch (e) {
      await failJob(t, job, cut(e instanceof Error ? e.message : String(e)));
    }
  }
  const open = (await deps.store.jobs(project.id, { status: ["queued", "leased"] })).length > 0;
  return { job: null, wait: open ? WAIT_BUSY_S : WAIT_IDLE_S };
}

const text = (v: Scalar | undefined): string => (v === null || v === undefined ? "" : String(v).trim());

function asObjects(body: BridgeRows): SourceRow[] {
  return body.rows.map((r) => {
    const o: SourceRow = {};
    body.columns.forEach((c, i) => {
      o[c] = r[i] ?? null;
    });
    return o;
  });
}
/** Rows by lower-cased column name: the packs name their output columns, SQL Server decides the capitals. */
function lower(body: BridgeRows): Record<string, Scalar>[] {
  const names = body.columns.map((c) => c.toLowerCase());
  return body.rows.map((r) => Object.fromEntries(names.map((c, i) => [c, r[i] ?? null])));
}

async function takeChunk(t: Tick, job: JobRow, body: BridgeRows): Promise<void> {
  const pid = t.project.id;
  if (job.kind === "companies") {
    const found: SourceCompany[] = lower(body).map((r) => ({ code: text(r.code), name: text(r.name), currency: text(r.currency) || null })).filter((c) => c.code);
    await saveCompanies(t.store, t.project, found, job.run_id);
  } else if (job.kind === "schema") {
    const bridge = await t.store.bridge(pid);
    if (!bridge) throw new StepError("The bridge program is not connected", "not_connected");
    const schema: SourceSchema = body.seq === 1 ? {} : { ...(bridge.schema ?? {}) };
    for (const r of lower(body)) {
      const table = text(r.table_name).toUpperCase();
      const column = text(r.column_name).toUpperCase();
      if (!table || !column) continue;
      const columns = schema[table] ?? [];
      if (!columns.includes(column)) schema[table] = [...columns, column];
    }
    await t.store.updateBridge(bridge.id, { schema });
  } else if (job.kind === "currency" && job.company) {
    const currency = body.seq === 1 ? text(lower(body)[0]?.currency) : "";
    const c = (await t.store.companies(pid)).find((x) => x.old_code === job.company);
    // No answer is no error: the currency stays unknown and the check does not hold a balance back for it.
    if (currency && c && !c.old_currency) {
      const own = (c.mode === "as_is" || c.mode === "change") && !c.new_currency;
      await t.store.saveCompanies(pid, [{
        old_code: c.old_code, old_name: c.old_name, old_currency: currency, mode: c.mode, new_code: c.new_code, new_name: c.new_name,
        new_currency: own ? currency : c.new_currency, key_prefix: c.key_prefix, restart_numbers: c.restart_numbers,
      }]);
    }
  } else if (job.kind === "read" && job.object && job.company) {
    await storeRows(t, job.object, job.company, asObjects(body));
    if (body.seq === 1 && body.columns.length) await noteColumns(t, job.object, body.columns);
  } else if (job.kind === "control" && job.metric && job.company) {
    if (body.seq === 1) {
      const n = parseNumber(lower(body)[0]?.amount ?? null);
      await t.store.saveTotals(pid, null, [{ metric: job.metric, company: job.company, old_amount: n.ok ? n.value : null, new_amount: null }]);
    }
  }
}

async function lastChunk(t: Tick, job: JobRow): Promise<void> {
  if (job.kind === "schema") await expandRead(t.store, t.project, job, { currency: !!pack(t).currencySql });
  else if (job.kind === "read" && job.object) await finishRead(t, job.object);
}

/**
 * Takes one chunk of rows. Chunks count from 1; one that was taken before is acknowledged and nothing is done, one that skips ahead is refused.
 * Throws when the rows could not be stored, so the bridge program hears a failure and the job is handed out again later.
 */
export async function acceptRows(deps: RunnerDeps, project: ProjectRow, body: BridgeRows): Promise<BridgeAnswer> {
  const t = newTick(deps, project);
  const job = (await deps.store.jobs(project.id)).find((j) => j.id === body.job && j.worker === "bridge");
  if (!job) return { ok: false, error: "Unknown job" };
  // The last chunk sent again after its answer was lost.
  if (job.status === "done") return { ok: true };
  if (!unfinished(job) || job.status !== "leased") return { ok: false, error: "This job is no longer open" };
  if (!(await runOf(t, job)).go) return { ok: false, error: "This job is no longer open" };

  if (body.error) {
    // The old database refused the SELECT, perhaps after some chunks: half an object is worse than none.
    if (job.kind === "read" && job.object && job.company) await deps.store.clearRaw(project.id, job.object, job.company);
    await failJob(t, job, cut(body.error));
    return { ok: true };
  }
  const state: RState = job.state;
  const last = state.last_seq ?? 0;
  if (body.seq <= last) return { ok: true };
  if (body.seq !== last + 1) return { ok: false, error: `Chunk ${last + 1} is expected, not ${body.seq}` };

  try {
    await takeChunk(t, job, body);
    if (body.done) await lastChunk(t, job);
  } catch (e) {
    if (e instanceof StepError) {
      await failJob(t, job, cut(e.message));
      return { ok: false, error: e.message };
    }
    throw e;
  }
  const next: RState = { ...state, last_seq: body.seq, rows: (state.rows ?? 0) + body.rows.length };
  if (body.done) await deps.store.finishJob(job.id, { status: "done", state: next, message: null });
  else await deps.store.finishJob(job.id, { status: "leased", state: next, not_before: isoAfter(deps, BRIDGE_LEASE_S * 1000) });
  return { ok: true };
}
