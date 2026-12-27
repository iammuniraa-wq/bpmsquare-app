import type { JobKind, JobRow, ProjectRow, RunRow } from "../contract";
import type { RunnerDeps } from "./deps";
import { checkStep, targetValuesStep } from "./check";
import { companyStep, finishStep, loadStep, runCounts, totalsStep } from "./load";
import { evidenceStep } from "./evidence";
import { itemStep } from "./item";
import { companiesStep, controlStep, readStep } from "./read";
import type { RState, StepResult, Tick } from "./util";
import { CUT_LINE, LEASE_S, MAX_CUTS, MAX_TRIES, RESERVE_MS, RETRY_BASE_MS, StepError, errorText, isoAfter, newTick, retryable } from "./util";

// The work queue. A tick claims the first job of the project that is due, does ONE small step of it, saves where the job stands, and claims again
// until the time is nearly up. Nothing is remembered outside the store, so a tick may be cut off anywhere: the job stays leased, the lease runs out,
// and the next tick does the same step again from the state saved last. Every step is written so that doing it twice is harmless.

type Step = (t: Tick, job: JobRow, run: RunRow | null) => Promise<StepResult>;

const bridgeOnly: Step = async () => {
  throw new StepError("This job is read by the bridge program", "plan");
};
const STEPS: Record<JobKind, Step> = {
  companies: companiesStep, schema: bridgeOnly, currency: bridgeOnly, read: readStep, control: controlStep,
  target_values: targetValuesStep, check: checkStep,
  company: companyStep, load: loadStep,
  // A load asks for its own ticket, so no poll job is ever planned; one found in the queue has nothing to do.
  poll: async () => ({ done: true }),
  totals: totalsStep, finish: finishStep,
  evidence: evidenceStep,
  item: itemStep,
};

const withoutTries = (state: RState): RState => {
  const { tries: _tries, cut: _cut, ...rest } = state;
  return rest;
};

/** The job is over for good. With a run: the run fails first and its other jobs stop, so that a cut-off between the two can never leave a failed run loading on. */
export async function failJob(t: Tick, job: JobRow, message: string): Promise<void> {
  if (job.run_id) {
    const run = (await t.store.runs(t.project.id)).find((r) => r.id === job.run_id);
    if (run && run.status === "running") {
      const { loaded, missing } = await runCounts(t);
      await t.store.updateRun(run.id, { status: "failed", finished_at: t.deps.now().toISOString(), loaded, failed: missing, message });
    }
    await t.store.finishJob(job.id, { status: "failed", message });
    await t.store.stopJobs(t.project.id, job.run_id);
    return;
  }
  await t.store.finishJob(job.id, { status: "failed", message });
}

/** A run that is not running any more has no work: whatever of it is still queued stops here. True when the job may go on. */
export async function runOf(t: Tick, job: JobRow): Promise<{ run: RunRow | null; go: boolean }> {
  if (!job.run_id) return { run: null, go: true };
  const run = (await t.store.runs(t.project.id)).find((r) => r.id === job.run_id) ?? null;
  if (run && run.status === "running") return { run, go: true };
  await t.store.stopJobs(t.project.id, job.run_id);
  return { run, go: false };
}

async function step(t: Tick, job: JobRow): Promise<void> {
  const state: RState = job.state ?? {};
  try {
    const { run, go } = await runOf(t, job);
    if (!go) return;
    // A reading list gives up on its own (stored as not read, the reading goes on); any other job fails here.
    if ((state.cut ?? 0) >= MAX_CUTS && job.kind !== "evidence") {
      await failJob(t, job, CUT_LINE);
      return;
    }
    const result = await STEPS[job.kind](t, job, run);
    if (result.done) await t.store.finishJob(job.id, { status: "done", state: withoutTries(result.state ?? state), message: null });
    else await t.store.finishJob(job.id, { status: "queued", state: withoutTries(result.state), not_before: isoAfter(t.deps, result.waitMs ?? 0), message: null });
  } catch (e) {
    const tries = (state.tries ?? 0) + 1;
    const message = errorText(e);
    if (retryable(e) && tries < MAX_TRIES) {
      // The state is the one the job was claimed with, or what the step itself saved on the way; only the count of tries is added.
      const fresh = (await t.store.jobs(t.project.id, { run_id: job.run_id })).find((j) => j.id === job.id);
      const { cut: _cut, ...kept } = (fresh?.state ?? state) as RState;
      const again: RState = { ...kept, tries };
      await t.store.finishJob(job.id, { status: "queued", state: again, not_before: isoAfter(t.deps, RETRY_BASE_MS * 2 ** (tries - 1)), message });
    } else {
      await failJob(t, job, message);
    }
  }
}

/** Does work for one project until `budgetMs` is nearly used up or nothing is due. `worked`: the number of steps done. */
export async function tick(deps: RunnerDeps, projectId: string, budgetMs: number): Promise<{ worked: number }> {
  const started = deps.now().getTime();
  const reserve = Math.min(RESERVE_MS, budgetMs / 2);
  const project: ProjectRow | null = await deps.store.project(projectId);
  if (!project || project.stage === "cleared") return { worked: 0 };
  const t = newTick(deps, project);
  let worked = 0;
  while (budgetMs - (deps.now().getTime() - started) > reserve) {
    const job = await deps.store.claimJob(projectId, "server", LEASE_S);
    if (!job) break;
    await step(t, job);
    worked += 1;
  }
  return { worked };
}
