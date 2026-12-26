import type { ProjectRow } from "../contract";
import { METRICS } from "../contract";
import { planCheck, planRead, planRun } from "../runner/plan";
import { tick } from "../runner/tick";
import type { ApiDeps } from "./deps";
import { ApiError, bool, oneOf, readJson, str } from "./http";
import { assertAnswered, assertOpen, projectOf, runningRun, removeStoredFiles } from "./guard";
import { signCheck, projectView, tickKey, totalsView } from "./view";

export const TICK_BUDGET_MS = 45_000;

async function system(deps: ApiDeps, projectId: string, role: "source" | "target_test" | "target_live") {
  return (await deps.store.systems(projectId)).find((s) => s.role === role);
}
const label = (p: ProjectRow) => `${p.ref} ${p.name}`;

/** Once a final run has finished the migration is live. Run by every tick, so it holds whoever finished the run. */
export async function syncStage(deps: ApiDeps, p: ProjectRow): Promise<void> {
  if (p.stage !== "signed_off") return;
  if ((await deps.store.runs(p.id)).some((r) => r.kind === "final" && r.status === "done")) await deps.store.updateProject(p.id, { stage: "live" });
}

export async function read(deps: ApiDeps, id: string) {
  const p = await projectOf(deps.store, id);
  assertOpen(p);
  if (await runningRun(deps.store, p.id)) throw new ApiError(409, "A run is going. Stop it before reading again");
  if (p.access === "files") throw new ApiError(422, "Files are uploaded on each object");
  await assertAnswered(deps.store, p.id);
  if (p.access === "bridge") {
    const b = await deps.store.bridge(p.id);
    if (!b || b.revoked_at) throw new ApiError(422, "Connect the bridge program first");
  } else if ((await system(deps, p.id, "source"))?.status !== "ok") {
    throw new ApiError(422, "Connect and test the old system first");
  }
  await planRead(deps.store, p);
  if (p.stage === "setup") await deps.store.updateProject(p.id, { stage: "testing" });
  return projectView(deps, p.id);
}

export async function check(deps: ApiDeps, id: string) {
  const p = await projectOf(deps.store, id);
  assertOpen(p);
  if (await runningRun(deps.store, p.id)) throw new ApiError(409, "A run is going");
  await assertAnswered(deps.store, p.id);
  await planCheck(deps.store, p);
  return projectView(deps, p.id);
}

export async function startRun(deps: ApiDeps, id: string) {
  const p = await projectOf(deps.store, id);
  assertOpen(p);
  if (await runningRun(deps.store, p.id)) throw new ApiError(409, "A run of this migration is still going");
  if ((await system(deps, p.id, "target_test"))?.status !== "ok") throw new ApiError(422, "Connect and test the new test system first");
  await assertAnswered(deps.store, p.id);
  await planRun(deps.store, p, "test", deps.userId);
  if (p.stage === "setup") await deps.store.updateProject(p.id, { stage: "testing" });
  return projectView(deps, p.id);
}

export async function stop(deps: ApiDeps, id: string) {
  const p = await projectOf(deps.store, id);
  if (p.stage === "cleared") throw new ApiError(409, "The data of this migration has been cleared");
  await deps.store.stopJobs(p.id);
  for (const r of await deps.store.runs(p.id)) {
    if (r.status === "running") await deps.store.updateRun(r.id, { status: "stopped", finished_at: deps.now().toISOString(), message: "Stopped" });
  }
  return projectView(deps, p.id);
}

export async function sign(deps: ApiDeps, id: string) {
  const p = await projectOf(deps.store, id);
  if (p.stage === "live" || p.stage === "cleared") throw new ApiError(409, "This migration can no longer be signed off");
  const state = await signCheck(deps, p);
  if (!state.ok) throw new ApiError(409, state.why ?? "This migration cannot be signed off yet");
  await deps.store.updateProject(p.id, { stage: "signed_off", signed_off_by: deps.userId, signed_off_at: deps.now().toISOString(), signed_off_run: state.run });
  await deps.audit({ id: p.id, label: label(p), action: "update", note: "Signed off" });
  return projectView(deps, p.id);
}

export async function final(deps: ApiDeps, id: string) {
  const p = await projectOf(deps.store, id);
  if (p.stage !== "signed_off") throw new ApiError(409, "Sign off the migration before the final load");
  if (await runningRun(deps.store, p.id)) throw new ApiError(409, "A run of this migration is still going");
  if ((await deps.store.runs(p.id)).some((r) => r.kind === "final" && r.status === "done")) throw new ApiError(409, "The final load has already been done");
  if ((await system(deps, p.id, "target_live"))?.status !== "ok") throw new ApiError(422, "Connect and test the new live system first");
  await planRun(deps.store, p, "final", deps.userId);
  await deps.audit({ id: p.id, label: label(p), action: "update", note: "Final load started" });
  return projectView(deps, p.id);
}

export async function clear(deps: ApiDeps, id: string) {
  const p = await projectOf(deps.store, id);
  if (p.stage === "cleared") throw new ApiError(409, "The data of this migration has already been cleared");
  if (await runningRun(deps.store, p.id)) throw new ApiError(409, "A run is going. Stop it before clearing the data");
  await deps.store.stopJobs(p.id);
  await removeStoredFiles(deps, p.id);
  await deps.store.clearData(p.id);
  await deps.store.updateProject(p.id, { stage: "cleared" });
  await deps.audit({ id: p.id, label: label(p), action: "update", note: "Data cleared" });
  return projectView(deps, p.id);
}

export async function tickProject(deps: ApiDeps, id: string, budgetMs = TICK_BUDGET_MS) {
  const p = await projectOf(deps.store, id);
  if (p.stage !== "cleared") {
    await tick(deps.runner, p.id, budgetMs);
    const fresh = await deps.store.project(p.id);
    if (fresh) await syncStage(deps, fresh);
  }
  return projectView(deps, p.id);
}

const MAX_TICKS = 500;

/** The user says a total the new system cannot give back was checked by hand (or takes that back). */
export async function checkTotal(deps: ApiDeps, id: string, request: Request) {
  const p = await projectOf(deps.store, id);
  if (p.stage === "cleared") throw new ApiError(409, "The data of this migration has been cleared");
  const b = await readJson(request);
  const runId = str(b.run_id, "Run", { max: 64, required: true });
  const metric = oneOf(b.metric, "Total", METRICS);
  const company = str(b.company, "Company", { max: 30, required: true });
  const checked = bool(b.checked, "Checked");
  if (!(await deps.store.runs(p.id)).some((r) => r.id === runId && (r.status === "done" || r.status === "gaps"))) throw new ApiError(404, "Run not found");
  if (!deps.runner.targets[p.target_type].unreadable?.includes(metric)) throw new ApiError(422, "This total is read from the new system");
  const key = tickKey(runId, metric, company);
  const unsigns = !checked && p.stage === "signed_off" && p.signed_off_run === runId;
  if (unsigns) await assertAnswered(deps.store, p.id);
  const others = (p.options.checked ?? []).filter((k) => k !== key);
  await deps.store.updateProject(p.id, { options: { ...p.options, checked: checked ? [...others, key].slice(-MAX_TICKS) : others } });
  if (unsigns) await deps.store.updateProject(p.id, { stage: "testing", signed_off_by: null, signed_off_at: null, signed_off_run: null });
  await deps.audit({ id: p.id, label: label(p), action: "update", note: `${checked ? "Checked by hand" : "Check taken back"}: ${metric}, company ${company}` });
  return totalsView(deps, p.id);
}
