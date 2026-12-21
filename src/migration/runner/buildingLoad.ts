import type { JobRow, NewJob, ProjectRow, Store } from "../contract";
import { loadBuilding, type Built } from "../modules/buildInput";
import { loadPlan, mayLoad, type LoadItem } from "../modules/loadPlan";
import type { ModuleStore } from "../modules/store";
import type { RState } from "./util";

// Starting a load of one company (section 8 of docs/design/migration-2050.md): one run, one `item` job per set-up list in floor order, a read-again job for each
// list the new system must hold already, then the job that closes the run. Objects (how = run) are not part of it: the existing run loads them.

export class LoadError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "LoadError";
  }
}

export type LoadDeps = { store: Store; modules?: ModuleStore; userId: string | null; now(): Date; audit(p: { id: string; label: string; action: "create" | "update" | "delete"; note?: string }): Promise<void> };

/** The jobs of a load, from the picture. Pure. */
export function loadJobs(b: Built, o: { project: string; run: string; company: string; retry?: boolean }): NewJob[] {
  const mine = b.picture.items.filter((i) => i.company === o.company);
  const items: LoadItem[] = mine.map((i, n) => {
    const step = b.defs.find((d) => d.id === i.module)?.steps.find((s) => s.id === i.step);
    return { id: i.id, floor: i.floor, state: o.retry && i.state === "refused" ? "ready" : i.state, how: i.how, order: n, after: step && "after" in step && Array.isArray(step.after) ? (step.after as string[]) : [], reconcile: i.kind === "reconcile" };
  });
  const base = { project_id: o.project, run_id: o.run, worker: "server" as const, company: o.company };
  const jobs: NewJob[] = [];
  for (const s of loadPlan(items)) {
    if (s.how !== "odata" && s.how !== "package") continue;
    const [module, step] = s.id.split(":");
    jobs.push({ ...base, kind: "item", state: { module, step, phase: "check" } as RState });
  }
  for (const i of mine) {
    if (i.state !== "checked") continue;
    jobs.push({ ...base, kind: "evidence", state: { module: i.module, step: i.step, phase: "target", company: o.company, done: 0 } as RState });
  }
  jobs.push({ ...base, kind: "finish" });
  return jobs;
}

export async function startLoad(deps: LoadDeps, p: ProjectRow, o: { company: string; system: "test" | "live"; retry?: boolean }): Promise<void> {
  if (!deps.modules) throw new LoadError("The modules are not available", 503);
  if (p.stage === "cleared" || p.stage === "live") throw new LoadError("This migration is closed", 409);
  if (o.system === "live" && p.stage !== "signed_off") throw new LoadError("Sign off first", 409);
  if (o.system === "test" && p.stage === "signed_off") throw new LoadError("The test load is closed after sign-off. Use the live load", 409);
  if ((await deps.store.runs(p.id)).some((r) => r.status === "running")) throw new LoadError("A load is going", 409);
  if ((await deps.modules.pending(p.id)) !== null) throw new LoadError("Run the database update first", 409);
  const role = o.system === "live" ? "target_live" : "target_test";
  const system = (await deps.store.systems(p.id)).find((s) => s.role === role);
  if (!system || system.status !== "ok") throw new LoadError(o.system === "live" ? "Connect and test the live system first" : "Connect and test the test system first", 422);
  const b = await loadBuilding({ store: deps.store, modules: deps.modules, now: deps.now }, p);
  if (!b.targets.some((t) => t.code === o.company)) throw new LoadError("That company is not part of this migration", 422);
  if (b.reading.state === "reading" || b.reading.state === "waiting" || b.reading.state === "none") throw new LoadError("D365 has not been read yet", 409);
  if (b.picture.cards.some((c) => c.blocks)) throw new LoadError("Answer the open question first", 409);
  const mine = b.picture.items.filter((i) => i.company === o.company);
  const ready = o.retry ? mine.map((i) => ({ state: i.state === "refused" ? ("ready" as const) : i.state })) : mine;
  if (!mayLoad(ready)) throw new LoadError("Nothing is ready to load", 409);
  const run = await deps.store.createRun(p.id, { kind: o.system === "live" ? "final" : "test", started_by: deps.userId }).catch((e: unknown) => {
    if ((e as { code?: string } | null)?.code === "running") throw new LoadError("A load is going", 409);
    throw e;
  });
  const jobs = loadJobs(b, { project: p.id, run: run.id, company: o.company, retry: o.retry });
  await deps.store.addJobs(jobs);
  if (p.stage === "setup") await deps.store.updateProject(p.id, { stage: "testing" });
  await deps.audit({ id: p.id, label: `${p.ref} ${p.name}`, action: "update", note: `Load started: company ${o.company}, ${o.system} system` });
}

export type { JobRow };
