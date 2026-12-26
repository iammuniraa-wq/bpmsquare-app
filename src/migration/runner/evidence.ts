import type { JobRow, NewJob, OnlineClient, ProjectRow, Store, SystemRole, SystemRow } from "../contract";
import { OnlineError } from "../contract";
import { startOf, systemOf, BUILD, CHECK } from "../modules/buildInput";
import { scopeOf } from "../modules/copy";
import { MODULES } from "../modules/defs";
import { defsFor } from "../modules/copyDefs";
import { fieldsOf } from "../modules/entity";
import { floorAvailable, floorOf, floorRank, FLOOR_BY_ID } from "../modules/floors";
import type { ModuleStore } from "../modules/store";
import type { ModuleDef, StepDef, StepExtra } from "../modules/types";
import { paced } from "../online/pace";
import { readList } from "./lists";
import type { RState, StepResult, Tick } from "./util";
import { DEFAULT_WAIT_S, StepError } from "./util";

// The reading job (section 5.1 of docs/design/migration-2050.md): one job per set-up list, in three small phases that each resume where they stopped:
// fields (the field list and the name of the list), source (the source company's records), target (what each target company holds now).
// Reading never writes to D365. A list D365 does not answer is stored as unread with D365's one line; it is never taken for missing.

type EntityStep = Extract<StepDef, { kind: "entity" }>;
const PHASES = ["fields", "source", "target"] as const;
const ENTITY_NAME = /^[A-Za-z][A-Za-z0-9_]{1,59}$/;

const modulesOf = (t: Tick): ModuleStore => {
  if (!t.deps.modules) throw new StepError("The module store is not available here", "plan");
  return t.deps.modules;
};

/** The client of one system with the pacing of 5.3 in front of it. A call made while D365 asks us to wait fails at once with the seconds left. */
async function clientOf(t: Tick, role: SystemRole): Promise<OnlineClient> {
  const system: SystemRow | undefined = (await t.store.systems(t.project.id)).find((s) => s.role === role);
  if (!system || system.status !== "ok") throw new StepError(role === "source" ? "The source system is not connected" : "The new system is not connected", "not_connected");
  return paced(await t.deps.client(system, { retryOn429: false })).client;
}

/** The reading as a whole lives on the build/check row, next to what the old checks kept there. */
export async function touchReading(store: ModuleStore, projectId: string, patch: (r: NonNullable<StepExtra["reading"]>) => NonNullable<StepExtra["reading"]>, at: string): Promise<void> {
  const row = (await store.steps(projectId, BUILD)).find((r) => r.step === CHECK);
  const old = row?.extra.reading ?? { at, lists: 0, done: 0, waiting_until: null, failed: 0, message: null };
  await store.saveStep(projectId, BUILD, CHECK, { extra: { ...(row?.extra ?? {}), reading: patch(old) } });
}

/** D365's own line when it gave one, else the generic one. */
const refusedLine = (why: string | null): string => (why ? `D365 did not give this list: ${why}` : "D365 did not give this list.");

/** The reading line names the list it is about. */
const namedLine = (label: string, line: string): string => `${label}: ${line}`;

const unreadable = (e: unknown): e is OnlineError => e instanceof OnlineError && e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429;

export async function evidenceStep(t: Tick, job: JobRow): Promise<StepResult> {
  const store = modulesOf(t);
  const state: RState = job.state ?? {};
  const def = defsFor(t.project).find((m) => m.id === state.module);
  const step = def?.steps.find((s) => s.id === state.step);
  if (!def || !step || step.kind !== "entity") throw new StepError("This list is not part of the module", "plan");
  const phase = (PHASES as readonly string[]).includes(state.phase ?? "") ? (state.phase as (typeof PHASES)[number]) : "fields";
  const now = t.deps.now().toISOString();
  const single = !!state.company;
  const finish = async (found: boolean, message: string | null): Promise<StepResult> => {
    if (!single) await touchReading(store, t.project.id, (r) => ({ ...r, done: r.done + 1, failed: r.failed + (found ? 0 : 1), message: found || !message ? r.message : namedLine(step.label, message) }), now);
    return { done: true };
  };
  const next = (to: (typeof PHASES)[number]): StepResult => ({ done: false, state: { ...state, phase: to } });
  try {
    return await run(t, store, def, step, state, phase, single, finish, next, now);
  } catch (e) {
    if (e instanceof OnlineError && e.status === 429) {
      const wait = e.retryAfter ?? DEFAULT_WAIT_S;
      await touchReading(store, t.project.id, (r) => ({ ...r, waiting_until: new Date(t.deps.now().getTime() + wait * 1000).toISOString() }), now);
      return { done: false, state, waitMs: wait * 1000 };
    }
    if (unreadable(e)) {
      const line = refusedLine(e.message.slice(0, 200));
      await markList(store, t.project.id, def.id, step.id, { found: false, message: line, at: now });
      return finish(false, line);
    }
    throw e;
  }
}

async function markList(store: ModuleStore, projectId: string, module: string, step: string, list: NonNullable<StepExtra["list"]>): Promise<void> {
  const row = await store.step(projectId, module, step);
  await store.saveStep(projectId, module, step, { extra: { ...(row?.extra ?? {}), list } });
}

async function run(
  t: Tick, store: ModuleStore, def: ModuleDef, step: EntityStep, state: RState, phase: (typeof PHASES)[number], single: boolean,
  finish: (found: boolean, message: string | null) => Promise<StepResult>, next: (to: (typeof PHASES)[number]) => StepResult, now: string,
): Promise<StepResult> {
  const p = t.project;
  const adapter = t.deps.targets[p.target_type];
  const pid = p.id;
  let row = await store.step(pid, def.id, step.id);
  const role: SystemRole = systemOf(p) === "live" ? "target_live" : "target_test";

  if (phase === "fields") {
    const again = !!state.reset;
    if (!row?.model || again) {
      if (step.entity.public && !ENTITY_NAME.test(step.entity.public)) {
        await markList(store, pid, def.id, step.id, { found: false, message: "The name of this entity is not valid.", at: now });
        return finish(false, "The name of this entity is not valid.");
      }
      if (step.entity.public && adapter.entityFieldsByName) {
        const names = [...new Set([row?.extra.entity, step.entity.public, ...(step.entity.alt ?? [])].filter((n): n is string => !!n && ENTITY_NAME.test(n)))];
        const at = state.alt ?? 0;
        const name = names[at] ?? step.entity.public;
        const more = at + 1 < names.length;
        const tryNext = (): StepResult => ({ done: false, state: { ...state, phase: "fields", alt: at + 1 } });
        const noneKnown = async (): Promise<StepResult> => {
          const line = `D365 knows none of these names: ${names.join(", ")}.`;
          await markList(store, pid, def.id, step.id, { found: false, message: line, at: now });
          return finish(false, line);
        };
        let r: Awaited<ReturnType<NonNullable<typeof adapter.entityFieldsByName>>>;
        try {
          r = await adapter.entityFieldsByName(await clientOf(t, role), name);
        } catch (e) {
          if (unreadable(e) && more) return tryNext();
          if (unreadable(e) && e.status === 404 && names.length > 1) return noneKnown();
          throw e;
        }
        // A metadata answer with no field and no list means D365 does not know the name.
        if (!r.fields.length && !r.set && !step.entity.set && names.length > 1) return more ? tryNext() : noneKnown();
        const set = r.set ?? step.entity.set ?? null;
        const extra = { ...(row?.extra ?? {}), ...(step.entity.alt ? { entity: name } : {}), set, shared: r.company === null || r.company === undefined ? null : !r.company, list: set ? { found: true, message: null, at: now } : { found: false, message: "D365 does not name the list of this entity.", at: now } };
        await store.saveStep(pid, def.id, step.id, { model: r.fields, extra });
        row = await store.step(pid, def.id, step.id);
        if (!set) return finish(false, "D365 does not name the list of this entity.");
      }
    }
    return next("source");
  }

  const fields = fieldsOf(step, row?.model ?? null);
  const hasCo = row?.model?.length ? row.model.some((f) => f.name.toLowerCase() === "dataareaid") : null;
  const scope = scopeOf(step.entity, row?.model ?? null, hasCo);
  const set = row?.extra.set ?? step.entity.set ?? null;
  if (!set) {
    const line = "The list of this item is not known.";
    await markList(store, pid, def.id, step.id, { found: false, message: line, at: now });
    return finish(false, line);
  }
  const select = fields.map((f) => f.name);
  const start = startOf(p);
  const sourceCode = p.options.copy_company ?? null;
  const targets = (p.options.copy_targets?.length ? p.options.copy_targets.map((c) => c.code) : (await t.store.companies(pid)).filter((c) => c.mode !== "skip").map((c) => c.new_code));

  if (phase === "source") {
    if (!single && (start === "copy" || (start === "move" && p.source_type === "fo")) && sourceCode) {
      const why = { message: null as string | null };
      const rows = await readList(adapter, await clientOf(t, "source"), { set, scope, company: sourceCode, select, why });
      if (rows === null) {
        const line = refusedLine(why.message);
        await markList(store, pid, def.id, step.id, { found: false, message: line, at: now });
        return finish(false, line);
      }
      await store.putSource(pid, def.id, step.id, { rows, count: rows.length });
      await markList(store, pid, def.id, step.id, { found: true, message: null, at: now });
      // A list the source does not use costs one request, not one per target.
      if (start === "copy" && rows.length === 0) return finish(true, null);
    }
    return { done: false, state: { ...state, phase: "target", done: 0 } };
  }

  const roleName = systemOf(p);
  const codes = single ? [state.company as string] : targets;
  const i = state.done ?? 0;
  if (i >= codes.length) return finish(true, null);
  const why = { message: null as string | null };
  const rows = await readList(adapter, await clientOf(t, role), { set, scope, company: codes[i], select, why });
  if (rows === null) {
    const line = refusedLine(why.message);
    await markList(store, pid, def.id, step.id, { found: false, message: line, at: now });
    return finish(false, line);
  }
  await store.putThere(pid, def.id, step.id, `${roleName}:${codes[i]}`, rows);
  if (!row?.extra.list?.found) await markList(store, pid, def.id, step.id, { found: true, message: null, at: now });
  return i + 1 >= codes.length ? finish(true, null) : { done: false, state: { ...state, phase: "target", done: i + 1 } };
}

/** The lists a reading covers, bottom floor first. */
export function readingItems(defs: readonly ModuleDef[] = MODULES): { module: ModuleDef["id"]; step: string }[] {
  const out: { module: ModuleDef["id"]; step: string; rank: number; order: number }[] = [];
  for (const d of defs.filter((x) => x.available)) {
    d.steps.forEach((s, order) => {
      // With neither a list nor a name D365 would know, there is nothing to ask for: the item is by hand.
      if (s.kind !== "entity" || (!s.entity.set && !ENTITY_NAME.test(s.entity.public ?? ""))) return;
      const floor = floorOf(s, d.id);
      if (!floorAvailable(FLOOR_BY_ID[floor], defs)) return;
      out.push({ module: d.id, step: s.id, rank: floorRank(floor), order });
    });
  }
  return out.sort((a, b) => a.rank - b.rank || a.order - b.order).map(({ module, step }) => ({ module, step }));
}

/** Plans the jobs of a reading: every list, bottom floor first. Whatever is still waiting of an earlier reading stops. `again` also reads the field lists once more. */
export async function planReading(store: Store, modules: ModuleStore, project: ProjectRow, o: { again?: boolean; at: string; defs?: readonly ModuleDef[] }): Promise<number> {
  const open = (await store.jobs(project.id, { status: ["queued", "leased"] })).filter((j) => j.kind === "evidence");
  for (const j of open) await store.finishJob(j.id, { status: "stopped" });
  const items = readingItems(o.defs ?? defsFor(project));
  const jobs: NewJob[] = items.map((i) => ({ project_id: project.id, kind: "evidence", worker: "server", state: { module: i.module, step: i.step, phase: "fields", ...(o.again ? { reset: true } : {}) } as RState }));
  await touchReading(modules, project.id, () => ({ at: o.at, lists: jobs.length, done: 0, waiting_until: null, failed: 0, message: null }), o.at);
  if (jobs.length) await store.addJobs(jobs);
  return jobs.length;
}
