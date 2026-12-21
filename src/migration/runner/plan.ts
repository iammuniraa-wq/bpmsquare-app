import type { JobRow, Metric, NewJob, ObjectId, ProjectRow, RunKind, RunRow, Store, TargetAdapter } from "../contract";
import { METRICS } from "../contract";
import { OBJECTS } from "../model/objects";
import { METRIC_OBJECT } from "../engine/totals";
import type { RState } from "./util";
import { newCompanies, targetRole, unfinished } from "./util";

// What has to be done, as jobs in the order they run. A plan is laid in stages, because each stage needs what the one before found:
// the companies before the reading, the check before the load. The last job of a stage plans the next one, and marks the first job it adds
// with its own id (`after`), so the same step run twice plans once.

/** A plan that cannot start; `code` tells why: closed | not_signed | not_connected | nothing. */
export class PlanError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
    this.name = "PlanError";
  }
}

const withState = (job: NewJob, state: RState): NewJob => ({ ...job, state });
const includedObjects = async (store: Store, projectId: string): Promise<ObjectId[]> => {
  const on = new Set((await store.objects(projectId)).filter((o) => o.included).map((o) => o.object));
  return OBJECTS.filter((o) => on.has(o.id)).map((o) => o.id);
};

async function backToTesting(store: Store, project: ProjectRow): Promise<void> {
  if (project.stage === "signed_off") await store.updateProject(project.id, { stage: "testing", signed_off_by: null, signed_off_at: null, signed_off_run: null });
}

/** Asking the old system which companies it has (and, through the bridge, which columns). The reading itself is planned when the answer is in. */
function discovery(project: ProjectRow, runId: string | null): NewJob[] {
  const base = { project_id: project.id, run_id: runId };
  if (project.access === "bridge") return [{ ...base, kind: "companies", worker: "bridge" }, { ...base, kind: "schema", worker: "bridge" }];
  return [{ ...base, kind: "companies", worker: "server" }];
}

/**
 * The jobs that put ONE object into ONE new company, in the order the building loads: the check that settles its records against what the new system holds now,
 * then the load. The first object of a run also reads the new system's codes and counts used values from zero. Every guard of a final load stays in
 * unansweredBatches and waitingRecords, which the caller runs before it adds these.
 */
export function objectJobs(project: ProjectRow, run: RunRow, object: ObjectId, company: string, o: { first: boolean }): NewJob[] {
  const base = { project_id: project.id, run_id: run.id, worker: "server" as const };
  return [
    ...(o.first ? [{ ...base, kind: "target_values" as const }] : []),
    withState({ ...base, kind: "check" as const, object }, { full: true, ...(o.first ? { reset: true } : {}) }),
    { ...base, kind: "load" as const, object, company },
  ];
}

/** Records of these objects that wait for a decision or were never checked. A final load does not start while there is one. */
export async function waitingRecords(store: Store, projectId: string, objects: readonly ObjectId[]): Promise<number> {
  let waiting = 0;
  for (const object of objects) {
    const c = await store.countRecords(projectId, object);
    waiting += c.waiting + c.read;
  }
  return waiting;
}

function checkJobs(projectId: string, runId: string | null, objects: readonly ObjectId[], full: boolean): NewJob[] {
  return objects.map((object, i) => withState({ project_id: projectId, run_id: runId, kind: "check", worker: "server", object }, full ? { full: true, ...(i === 0 ? { reset: true } : {}) } : {}));
}

/** Reads the old system again from the start. Rows already copied are replaced object by object as the new ones arrive. */
export async function planRead(store: Store, project: ProjectRow): Promise<void> {
  await backToTesting(store, project);
  if (project.access === "files") return planCheck(store, project);
  // A reading or a check that is still waiting would only work on rows about to be replaced.
  await store.stopJobs(project.id, null);
  await store.addJobs(discovery(project, null));
}

/** Checks the given objects again (all that are switched on when none are given), in load order, so a record always finds the new number of what it points to. */
export async function planCheck(store: Store, project: ProjectRow, objects?: ObjectId[]): Promise<void> {
  await backToTesting(store, project);
  const included = await includedObjects(store, project.id);
  const open = (await store.jobs(project.id, { run_id: null, status: ["queued", "leased"] })).filter((j) => j.kind === "check");
  if (!objects) {
    for (const j of open) await store.finishJob(j.id, { status: "stopped" });
    if (included.length) await store.addJobs(checkJobs(project.id, null, included, true));
    return;
  }
  const wanted = new Set(objects);
  const waiting = new Set(open.filter((j) => j.status === "queued" && !j.state.cursor).map((j) => j.object));
  const todo = included.filter((o) => wanted.has(o) && !waiting.has(o));
  if (todo.length) await store.addJobs(checkJobs(project.id, null, todo, false));
}

/** Starts a test run or the final load. Throws PlanError when it cannot start, and the store's { code: "running" } when another run is going. */
export async function planRun(store: Store, project: ProjectRow, kind: RunKind, userId: string | null): Promise<RunRow> {
  if (project.stage === "cleared" || project.stage === "live") throw new PlanError("This migration is closed", "closed");
  if (kind === "final" && project.stage !== "signed_off") throw new PlanError("Sign off the migration before the final load", "not_signed");
  const role = targetRole({ kind });
  const system = (await store.systems(project.id)).find((s) => s.role === role);
  if (!system || system.status !== "ok") throw new PlanError(kind === "final" ? "Connect and test the new live system first" : "Connect and test the new test system first", "not_connected");
  const included = await includedObjects(store, project.id);
  if (!included.length) throw new PlanError("Nothing is switched on to load", "nothing");

  const run = await store.createRun(project.id, { kind, started_by: userId });
  try {
    // Before anything is read again: the reading replaces the rows these batches are made of.
    if (kind === "final") await store.addJobs(await unansweredBatches(store, project.id, run.id));
    // The final load reads everything again first, so what goes live is the old system as it is now. Files cannot be read again.
    if (kind === "final" && project.access !== "files") await store.addJobs(discovery(project, run.id));
    else await store.addJobs(runChecks(project.id, run.id, included));
  } catch (e) {
    await store.updateRun(run.id, { status: "failed", finished_at: new Date().toISOString(), message: "The run could not be planned" });
    throw e;
  }
  if (kind === "test" && project.stage === "setup") await store.updateProject(project.id, { stage: "testing" });
  return run;
}

/**
 * Batches of earlier final loads that were sent and never answered for (stopped, or the connection gave up). Each is finished first, as the same batch
 * under the tag it was sent with: asked for if there is a ticket, sent again if not. Sent afresh, journal lines could reach the books twice.
 * While there is one, nothing that changes its records is allowed (api/guard.ts, assertAnswered).
 */
export async function unansweredBatches(store: Store, projectId: string, runId: string | null = null): Promise<NewJob[]> {
  const tags = new Map((await store.runs(projectId)).filter((r) => r.kind === "final" && r.id !== runId).map((r) => [r.id, r.tag]));
  const jobs: JobRow[] = [];
  for (const id of tags.keys()) jobs.push(...(await store.jobs(projectId, { run_id: id })).filter((j) => j.kind === "load"));
  // The newest job that names a record decides about it.
  const seen = new Set<string>();
  const out: NewJob[] = [];
  for (const j of jobs.sort((a, b) => b.seq - a.seq)) {
    const state: RState = j.state ?? {};
    const ids = (state.ids ?? []).filter((id) => !seen.has(id));
    for (const id of [...ids, ...(state.settled ?? [])]) seen.add(id);
    if (!ids.length) continue;
    const open = (await store.recordsByIds(projectId, ids)).filter((r) => !r.live_run && r.state !== "failed").map((r) => r.id);
    if (!open.length) continue;
    const tag = state.tag ?? tags.get(j.run_id as string);
    out.push(withState({ project_id: projectId, run_id: runId ?? j.run_id, kind: "load", worker: "server", object: j.object, company: j.company }, { ids: open, ticket: state.ticket, tag }));
  }
  return out.reverse();
}

function runChecks(projectId: string, runId: string, included: readonly ObjectId[]): NewJob[] {
  return [{ project_id: projectId, run_id: runId, kind: "target_values", worker: "server" }, ...checkJobs(projectId, runId, included, true)];
}

type Stage = { jobs: JobRow[]; mayPlan: boolean };
/** A stage is planned once, and never for a job somebody stopped while it worked. */
async function stage(store: Store, projectId: string, job: JobRow): Promise<Stage> {
  const jobs = await store.jobs(projectId, { run_id: job.run_id });
  const me = jobs.find((j) => j.id === job.id);
  const planned = jobs.some((j) => (j.state as RState).after === job.id);
  return { jobs, mayPlan: !!me && me.status !== "stopped" && !planned };
}
const marked = (jobs: NewJob[], after: string): NewJob[] => jobs.map((j, i) => (i === 0 ? withState(j, { ...(j.state as RState | undefined), after }) : j));

/** After the companies (and columns) are known: read every object of every company that moves, the control totals, the new system's codes, then check. */
export async function expandRead(store: Store, project: ProjectRow, job: JobRow, opts: { currency?: boolean; ownTotals?: readonly Metric[] } = {}): Promise<void> {
  const { mayPlan } = await stage(store, project.id, job);
  if (!mayPlan) return;
  const base = { project_id: project.id, run_id: job.run_id };
  const worker = project.access === "bridge" ? "bridge" as const : "server" as const;
  const moving = (await store.companies(project.id)).filter((c) => c.mode !== "skip");
  const companies = moving.map((c) => c.old_code).sort();
  const included = await includedObjects(store, project.id);
  const on = new Set(included);
  const jobs: NewJob[] = [];
  // Before the reading, so the check knows each company's currency.
  if (opts.currency) for (const c of moving.filter((x) => !x.old_currency).sort((a, b) => (a.old_code < b.old_code ? -1 : 1))) jobs.push({ ...base, kind: "currency", worker, company: c.old_code });
  for (const object of included) for (const company of companies) jobs.push({ ...base, kind: "read", worker, object, company });
  // A total the old system does not add up itself has no job: it is summed from the rows after the check.
  const separate = METRICS.filter((m) => !opts.ownTotals || opts.ownTotals.includes(m));
  for (const metric of separate) if (on.has(METRIC_OBJECT[metric])) for (const company of companies) jobs.push({ ...base, kind: "control", worker, metric, company });
  const connected = (await store.systems(project.id)).some((s) => s.role === "target_test" && s.status === "ok");
  if (job.run_id || connected) jobs.push({ ...base, kind: "target_values", worker: "server" });
  jobs.push(...checkJobs(project.id, job.run_id, included, true));
  if (jobs.length) await store.addJobs(marked(jobs, job.id));
}

/**
 * After the last check of a run: make sure of each new company, load object by object in load order, read the totals back, finish.
 * A final load does not start while a record waits: the run ends here, before anything reached the live system. Returns false in that case.
 */
export async function planLoads(store: Store, project: ProjectRow, run: RunRow, job: JobRow, adapter: TargetAdapter, now: () => Date): Promise<boolean> {
  const { jobs: all, mayPlan } = await stage(store, project.id, job);
  if (all.some((j) => j.id !== job.id && unfinished(j))) return true;
  if (!mayPlan) return true;
  const included = await includedObjects(store, project.id);
  if (run.kind === "final") {
    const waiting = await waitingRecords(store, project.id, included);
    if (waiting > 0) {
      const text = waiting === 1 ? "1 record waits for a decision" : `${waiting.toLocaleString("en-US")} records wait for a decision`;
      await store.updateRun(run.id, { status: "failed", finished_at: now().toISOString(), loaded: 0, failed: waiting, message: `${text}. Nothing was loaded into the live system` });
      return false;
    }
  }
  const base = { project_id: project.id, run_id: run.id, worker: "server" as const };
  const { codes, create } = newCompanies(await store.companies(project.id));
  const jobs: NewJob[] = create.map((c) => ({ ...base, kind: "company", company: c.new_code }));
  for (const object of included) if (adapter.supports(object)) for (const company of codes) jobs.push({ ...base, kind: "load", object, company });
  for (const company of codes) jobs.push({ ...base, kind: "totals", company });
  jobs.push({ ...base, kind: "finish" });
  await store.addJobs(marked(jobs, job.id));
  return true;
}
