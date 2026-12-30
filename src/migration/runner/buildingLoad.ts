import type { JobRow, NewJob, ObjectId, ProjectRow, RunRow, Store } from "../contract";
import { loadBuilding, type Built } from "../modules/buildInput";
import { FLOOR_BY_ID, type FloorId } from "../modules/floors";
import { holdsFloors, loadPlan, mayLoad, type LoadItem } from "../modules/loadPlan";
import type { ModuleStore } from "../modules/store";
import { objectJobs, unansweredBatches, waitingRecords } from "./plan";
import type { RState } from "./util";
import { newCompanies } from "./util";

// Starting a load of one company (section 8 of docs/design/migration-2050.md): one run, then in floor order one `item` job per set-up list and, in the same place of
// the order, the jobs of each object (customers, open invoices, terms, groups: how = run) that the existing runner loads; a read-again job for each list the new
// system must hold already; the totals; the job that closes the run. There is one load path: the object jobs are the ones planRun makes.

export class LoadError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "LoadError";
  }
}

export type LoadDeps = { store: Store; modules?: ModuleStore; userId: string | null; now(): Date; audit(p: { id: string; label: string; action: "create" | "update" | "delete"; note?: string }): Promise<void>; /** Whether the new system loads this object. All objects when absent. */ supports?(object: ObjectId): boolean };

/** The jobs of a load, from the picture. Pure. */
export function loadJobs(b: Built, o: { project: ProjectRow; run: RunRow; company: string; retry?: boolean; /** The company has to be made first. */ create?: boolean; supports?: (object: ObjectId) => boolean; /** Only these floors. All floors when absent. */ floors?: readonly FloorId[] }): NewJob[] {
  const mine = b.picture.items.filter((i) => i.company === o.company && (!o.floors || o.floors.includes(i.floor)));
  const objectOf = (id: string): ObjectId | null => {
    const [module, step] = id.split(":");
    const def = b.defs.find((d) => d.id === module)?.steps.find((s) => s.id === step);
    return def?.kind === "object" ? def.object : null;
  };
  const items: LoadItem[] = mine.map((i, n) => {
    const step = b.defs.find((d) => d.id === i.module)?.steps.find((s) => s.id === i.step);
    return { id: i.id, floor: i.floor, state: o.retry && i.state === "refused" ? "ready" : i.state, how: i.how, order: n, after: step && "after" in step && Array.isArray(step.after) ? (step.after as string[]) : [], reconcile: i.kind === "reconcile" };
  });
  const base = { project_id: o.project.id, run_id: o.run.id, worker: "server" as const, company: o.company };
  const jobs: NewJob[] = o.create ? [{ ...base, kind: "company" }] : [];
  let objects = 0;
  for (const s of loadPlan(items)) {
    if (s.how === "run") {
      const object = objectOf(s.id);
      // What is loaded stays loaded; an object the new system does not take has no load.
      if (!object || mine.find((i) => i.id === s.id)?.state === "loaded" || (o.supports && !o.supports(object))) continue;
      jobs.push(...objectJobs(o.project, o.run, object, o.company, { first: objects === 0 }));
      objects += 1;
      continue;
    }
    if (s.how !== "odata" && s.how !== "package") continue;
    const [module, step] = s.id.split(":");
    jobs.push({ ...base, kind: "item", state: { module, step, phase: "check" } as RState });
  }
  for (const i of mine) {
    if (i.state !== "checked") continue;
    const def = b.defs.find((d) => d.id === i.module)?.steps.find((s) => s.id === i.step);
    // A list held in the cockpit has nothing in D365 to read back.
    if (def?.kind === "entity" && def.entity.held) continue;
    jobs.push({ ...base, kind: "evidence", state: { module: i.module, step: i.step, phase: "target", company: o.company, done: 0 } as RState });
  }
  if (objects > 0) jobs.push({ ...base, kind: "totals" });
  jobs.push({ ...base, kind: "finish" });
  return jobs;
}

export async function startLoad(deps: LoadDeps, p: ProjectRow, o: { company: string; system: "test" | "live"; retry?: boolean; floors?: readonly FloorId[] }): Promise<void> {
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
  // A refusal card is the very question "load on?": answering it with retry is what starts this load.
  const floors = o.floors?.length ? o.floors : undefined;
  if (b.picture.cards.some((c) => c.blocks && (!floors || holdsFloors(c, floors)) && !(o.retry && c.rule === "refusal"))) throw new LoadError("Answer the open question first", 409);
  const mine = b.picture.items.filter((i) => i.company === o.company && (!floors || floors.includes(i.floor)));
  const ready = o.retry ? mine.map((i) => ({ state: i.state === "refused" ? ("ready" as const) : i.state })) : mine;
  if (!mayLoad(ready)) throw new LoadError("Nothing is ready to load", 409);
  const objects = (await deps.store.objects(p.id)).filter((x) => x.included).map((x) => x.object);
  // The same guard as the old final load: nothing goes live while a record still waits for a decision.
  if (o.system === "live") {
    const waiting = await waitingRecords(deps.store, p.id, objects);
    if (waiting > 0) throw new LoadError(`${waiting === 1 ? "1 record waits" : `${waiting.toLocaleString("en-US")} records wait`} for a decision. Nothing was loaded into the live system`, 409);
  }
  const run = await deps.store.createRun(p.id, { kind: o.system === "live" ? "final" : "test", started_by: deps.userId }).catch((e: unknown) => {
    if ((e as { code?: string } | null)?.code === "running") throw new LoadError("A load is going", 409);
    throw e;
  });
  const create = newCompanies(await deps.store.companies(p.id)).create.some((c) => c.new_code === o.company);
  // Before anything else: batches an earlier final load sent and never heard back about are finished first, under the tag they were sent with.
  if (o.system === "live") await deps.store.addJobs(await unansweredBatches(deps.store, p.id, run.id));
  const jobs = loadJobs(b, { project: p, run, company: o.company, retry: o.retry, create, supports: deps.supports, floors });
  await deps.store.addJobs(jobs);
  if (p.stage === "setup") await deps.store.updateProject(p.id, { stage: "testing" });
  await deps.audit({ id: p.id, label: `${p.ref} ${p.name}`, action: "update", note: `Load started: company ${o.company}, ${o.system} system${floors ? `, floors ${floors.map((f) => FLOOR_BY_ID[f].label).join(", ")}` : ""}` });
}

export type { JobRow };
