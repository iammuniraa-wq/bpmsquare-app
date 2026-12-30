import type { JobRow, NewJob, OnlineClient, ProjectRow, Store, SystemRole, SystemRow } from "../contract";
import { OnlineError } from "../contract";
import { startOf, systemOf, BUILD, CHECK } from "../modules/buildInput";
import { hasCompanyOf, scopeOf } from "../modules/copy";
import { MODULES } from "../modules/defs";
import { defsFor } from "../modules/copyDefs";
import { fieldsOf } from "../modules/entity";
import { assistItems, evaluate, type CompanyRows } from "../modules/assist";
import { numberedItems, type ContextFacts } from "../modules/context";
import { gated, mayRead } from "../modules/gate";
import { plainError } from "../modules/refusals";
import { floorAvailable, floorOf, floorRank, FLOOR_BY_ID } from "../modules/floors";
import type { ModuleStore } from "../modules/store";
import type { AssistState } from "../modules/assist";
import type { ModuleDef, StepDef, StepExtra } from "../modules/types";
import { paced } from "../online/pace";
import { countList, readList, type Row } from "./lists";
import type { RState, StepResult, Tick } from "./util";
import { CUT_LINE, DEFAULT_WAIT_S, MAX_CUTS, StepError } from "./util";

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
  const st: RState = job.state ?? {};
  const step = defsFor(t.project).find((m) => m.id === st.module)?.steps.find((s) => s.id === st.step);
  try {
    return await readStep(t, job);
  } catch (e) {
    throw step?.kind === "entity" ? plainError(step, e) : e;
  }
}

async function readStep(t: Tick, job: JobRow): Promise<StepResult> {
  const store = modulesOf(t);
  const state: RState = job.state ?? {};
  if (state.context) return contextStep(t, store, state);
  const def = defsFor(t.project).find((m) => m.id === state.module);
  const step = def?.steps.find((s) => s.id === state.step);
  if (def && step?.kind === "manual" && state.item) return assistStep(t, store, def, step, state);
  if (!def || !step || step.kind !== "entity") throw new StepError("This list is not part of the module", "plan");
  const phase = (PHASES as readonly string[]).includes(state.phase ?? "") ? (state.phase as (typeof PHASES)[number]) : "fields";
  const now = t.deps.now().toISOString();
  const single = !!state.company;
  const finish = async (found: boolean, message: string | null): Promise<StepResult> => {
    if (!single) await touchReading(store, t.project.id, (r) => ({ ...r, done: r.done + 1, failed: r.failed + (found ? 0 : 1), message: found || !message ? r.message : namedLine(step.label, message) }), now);
    return { done: true };
  };
  const next = (to: (typeof PHASES)[number]): StepResult => ({ done: false, state: { ...state, phase: to } });
  // A list a person has not switched on is not even read: nothing of it reaches the store, and what an earlier answer let in goes.
  if (gated(step) && !(await mayRead(store, t.project.id, def, step))) {
    await store.clearEvidence(t.project.id, def.id, step.id);
    return finish(true, null);
  }
  if ((state.cut ?? 0) >= MAX_CUTS) {
    await markList(store, t.project.id, def.id, step.id, { found: false, message: CUT_LINE, at: now });
    return finish(false, CUT_LINE);
  }
  try {
    return await run(t, store, def, step, state, phase, single, finish, next, now);
  } catch (e) {
    if (e instanceof OnlineError && e.status === 429) {
      const wait = e.retryAfter ?? DEFAULT_WAIT_S;
      await touchReading(store, t.project.id, (r) => ({ ...r, waiting_until: new Date(t.deps.now().getTime() + wait * 1000).toISOString() }), now);
      return { done: false, state, waitMs: wait * 1000 };
    }
    if (unreadable(e)) {
      const line = refusedLine(step.entity.personal ? null : e.message.slice(0, 200));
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
  const hasCo = hasCompanyOf(row);
  const scope = scopeOf(step.entity, row?.model ?? null, hasCo);
  const set = row?.extra.set ?? step.entity.set ?? null;
  if (!set) {
    const line = "The list of this item is not known.";
    await markList(store, pid, def.id, step.id, { found: false, message: line, at: now });
    return finish(false, line);
  }
  const openOnly = step.entity.openOnly;
  const select = [...new Set([...fields.map((f) => f.name), ...(openOnly ? [openOnly] : [])])];
  const start = startOf(p);
  const sourceCode = p.options.copy_company ?? null;
  const targets = (p.options.copy_targets?.length ? p.options.copy_targets.map((c) => c.code) : (await t.store.companies(pid)).filter((c) => c.mode !== "skip").map((c) => c.new_code));

  if (phase === "source") {
    if (!single && (start === "copy" || (start === "move" && p.source_type === "fo")) && sourceCode) {
      const why = { message: null as string | null };
      const rows = await readList(adapter, await clientOf(t, "source"), { set, scope, company: sourceCode, select, why });
      if (rows === null) {
        const line = refusedLine(step.entity.personal ? null : why.message);
        await markList(store, pid, def.id, step.id, { found: false, message: line, at: now });
        return finish(false, line);
      }
      const kept = openOnly ? openRows(rows, openOnly, now.slice(0, 10)) : rows;
      await store.putSource(pid, def.id, step.id, { rows: kept, count: kept.length });
      await markList(store, pid, def.id, step.id, { found: true, message: null, at: now });
      // A list the source does not use costs one request, not one per target.
      if (start === "copy" && kept.length === 0) return finish(true, null);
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
    const line = refusedLine(step.entity.personal ? null : why.message);
    await markList(store, pid, def.id, step.id, { found: false, message: line, at: now });
    return finish(false, line);
  }
  await store.putThere(pid, def.id, step.id, `${roleName}:${codes[i]}`, rows);
  if (!row?.extra.list?.found) await markList(store, pid, def.id, step.id, { found: true, message: null, at: now });
  return i + 1 >= codes.length ? finish(true, null) : { done: false, state: { ...state, phase: "target", done: i + 1 } };
}

/** The list behind one by-hand item, read on both sides and checked. What could not be read is said on the item and never taken for done. */
async function assistStep(t: Tick, store: ModuleStore, def: ModuleDef, step: Extract<StepDef, { kind: "manual" }>, state: RState): Promise<StepResult> {
  const item = step.items.find((i) => i.id === state.item);
  const assist = item?.assist;
  if (!item || !assist?.read) throw new StepError("This item has no list", "plan");
  const p = t.project;
  const read = assist.read;
  const adapter = t.deps.targets[p.target_type];
  const now = t.deps.now().toISOString();
  const role: SystemRole = systemOf(p) === "live" ? "target_live" : "target_test";
  const start = startOf(p);
  const sourceCode = p.options.copy_company ?? null;
  const codes = p.options.copy_targets?.length ? p.options.copy_targets.map((c) => c.code) : (await t.store.companies(p.id)).filter((c) => c.mode !== "skip").map((c) => c.new_code);
  const ref = assist.check?.kind === "refs" ? refItem(p, assist.check.item) : null;
  const list = { set: read.set, scope: read.scope ?? ("co" as const), select: read.fields ?? [] };
  if ((state.cut ?? 0) >= MAX_CUTS) {
    await keep(t, store, def, step, item, { source: null, target: null, missing: [], at: now, ok: null, message: CUT_LINE });
    await touchReading(store, p.id, (r) => ({ ...r, done: r.done + 1 }), now);
    return { done: true };
  }
  try {
    const rowsOf = async (r: SystemRole, q: typeof list, company: string): Promise<CompanyRows["rows"]> => readList(adapter, await clientOf(t, r), { ...q, company });
    const fromSource = !!sourceCode && (start === "copy" || (start === "move" && p.source_type === "fo"));
    // A "zero" check needs only how many: a view such as the unposted transactions answers a count at once but its rows outlast a server call.
    const zero = assist.check?.kind === "zero";
    const sourceCount = zero && fromSource && adapter.count ? await countList(adapter, await clientOf(t, "source"), { ...list, company: sourceCode! }) : undefined;
    const source = fromSource && sourceCount === undefined ? await rowsOf("source", list, sourceCode!) : null;
    const targets: CompanyRows[] = [];
    const refs: CompanyRows[] = [];
    for (const code of codes) {
      targets.push({ code, rows: assist.check?.kind === "zero" ? [] : await rowsOf(role, list, code) });
      if (ref) refs.push({ code, rows: await rowsOf(role, ref.list, code) });
    }
    const systems = await t.store.systems(p.id);
    const host = (r: SystemRole): string | undefined => systems.find((s) => s.role === r)?.config.url?.toLowerCase();
    const oneList = list.scope === "shared" && !!host("source") && host("source") === host(role);
    const result = evaluate({ assist, at: now, source, ...(sourceCount !== undefined ? { sourceCount } : {}), targets, oneList, ...(ref ? { refs: { field: ref.key, companies: refs } } : {}) });
    await keep(t, store, def, step, item, result);
  } catch (e) {
    if (e instanceof OnlineError && e.status === 429) {
      const wait = e.retryAfter ?? DEFAULT_WAIT_S;
      await touchReading(store, p.id, (r) => ({ ...r, waiting_until: new Date(t.deps.now().getTime() + wait * 1000).toISOString() }), now);
      return { done: false, state, waitMs: wait * 1000 };
    }
    if (!unreadable(e)) throw e;
    await keep(t, store, def, step, item, { source: null, target: null, missing: [], at: now, ok: null, message: refusedLine(e.message.slice(0, 200)) });
  }
  await touchReading(store, p.id, (r) => ({ ...r, done: r.done + 1 }), now);
  return { done: true };
}

// Lists that every company has records in, to tell which company the session works in when no numbered list has a record there.
const COMPANY_LISTS = ["PaymentTerms", "CustomerPaymentMethods", "VendorPaymentMethods"];

/** Reads who the connection writes as, the company its session works in, and each target company's sequences for the numbered items. Never writes. */
const ASKED = new Error("asked");
const MAX_CONTEXT_ASKS = 80;

/**
 * A client that sends one request per step and answers the rest from what earlier steps were told: the context read is replayed from the start each
 * step, so no step waits on the pacer and none runs long. It only reads: anything other than a GET is refused before it leaves.
 */
function oneAsk(real: OnlineClient, answers: Record<string, unknown>): OnlineClient {
  let asked = false;
  const refuse = (): never => { throw new StepError("The company check only reads", "plan"); };
  return {
    product: real.product, base: real.base,
    get: async <T>(path: string): Promise<T> => {
      if (path in answers) {
        const a = answers[path] as { s?: number } | null;
        if (a && typeof a === "object" && typeof a.s === "number" && Object.keys(a).length === 1) throw new OnlineError("D365 did not give this list.", a.s);
        return a as T;
      }
      if (asked) throw ASKED;
      asked = true;
      try {
        const got = await real.get<T>(path);
        answers[path] = got;
        return got;
      } catch (e) {
        if (e instanceof OnlineError && !e.retryable && e.status !== 429) answers[path] = { s: e.status };
        throw e;
      }
    },
    post: async () => refuse(), patch: async () => refuse(), putBytes: async () => refuse(), getBytes: async () => refuse(),
  };
}

async function contextStep(t: Tick, store: ModuleStore, state: RState): Promise<StepResult> {
  const p = t.project;
  const adapter = t.deps.targets[p.target_type];
  const now = t.deps.now().toISOString();
  const role: SystemRole = systemOf(p) === "live" ? "target_live" : "target_test";
  const numbered = numberedItems(defsFor(p));
  const codes = p.options.copy_targets?.length ? p.options.copy_targets.map((c) => c.code) : (await t.store.companies(p.id)).filter((c) => c.mode !== "skip").map((c) => c.new_code);
  const system = (await t.store.systems(p.id)).find((s) => s.role === role);
  const save = async (facts: ContextFacts): Promise<StepResult> => {
    const row = (await store.steps(p.id, BUILD)).find((r) => r.step === CHECK);
    await store.saveStep(p.id, BUILD, CHECK, { extra: { ...(row?.extra ?? {}), context: facts } });
    await touchReading(store, p.id, (r) => ({ ...r, done: r.done + 1 }), now);
    return { done: true };
  };
  const blank = (message: string): ContextFacts => ({ at: now, system: systemOf(p), user: null, company: null, how: null, message, sequences: {} });
  if (!adapter.context) return save(blank("This new system cannot tell it."));
  const answers = { ...(state.answers ?? {}) };
  if (Object.keys(answers).length >= MAX_CONTEXT_ASKS) return save(blank(CUT_LINE));
  try {
    // The small set-up lists come first: one of them has a record in nearly every company, so the session's company is found in a request or two.
    const sets = [...new Set([...COMPANY_LISTS, ...numbered.flatMap((n) => (n.set ? [n.set] : []))])];
    const client = oneAsk(await clientOf(t, role), answers);
    const read = await adapter.context(client, { clientId: system?.config.client_id ?? null, companies: codes, sequences: [...new Set(numbered.map((n) => n.sequence))], sets });
    return save({ at: now, system: systemOf(p), ...read });
  } catch (e) {
    if (e === ASKED) return { done: false, state: { ...state, answers } };
    if (e instanceof OnlineError && e.status === 429) {
      const wait = e.retryAfter ?? DEFAULT_WAIT_S;
      await touchReading(store, p.id, (r) => ({ ...r, waiting_until: new Date(t.deps.now().getTime() + wait * 1000).toISOString() }), now);
      return { done: false, state, waitMs: wait * 1000 };
    }
    if (!unreadable(e)) throw e;
    return save(blank(refusedLine(e.message.slice(0, 200))));
  }
}

/** The list of the item a "refs" check points at, and the field that holds its key. */
function refItem(p: ProjectRow, id: string): { list: { set: string; scope: ReturnType<typeof scopeOf>; select: string[] }; key: string } | null {
  const [module, step] = id.split(":");
  const found = defsFor(p).find((m) => m.id === module)?.steps.find((s) => s.id === step);
  if (found?.kind !== "entity" || !found.entity.set || !found.entity.keys?.length) return null;
  const key = found.entity.keys[found.entity.keys.length - 1];
  return { list: { set: found.entity.set, scope: scopeOf(found.entity, null, null), select: [key] }, key };
}

/** Stores what was found. The cockpit ticks what it proved and takes its tick (or a tick given without a reason) back when the check fails. */
async function keep(t: Tick, store: ModuleStore, def: ModuleDef, step: Extract<StepDef, { kind: "manual" }>, item: { id: string; label: string }, result: AssistState): Promise<void> {
  const row = await store.step(t.project.id, def.id, step.id);
  const ticks = { ...(row?.extra.ticks ?? {}) };
  const had = ticks[item.id];
  if (result.ok === true && !had) {
    ticks[item.id] = { by: null, at: result.at };
    await t.deps.audit?.({ id: t.project.id, label: `${t.project.ref} ${t.project.name}`, action: "update", note: `Checked in D365: ${item.label.slice(0, 80)}` });
  } else if (had && !had.reason && (result.ok === false || (result.ok === null && had.by === null))) delete ticks[item.id];
  await store.saveStep(t.project.id, def.id, step.id, { extra: { ...(row?.extra ?? {}), ticks, assist: { ...(row?.extra.assist ?? {}), [item.id]: result } } });
}

/** The lists a reading covers, bottom floor first. */
/** The rows still open on `today` (YYYY-MM-DD): `field` is empty, today or later, or D365's never-ending date. D365 gives an empty date as 1900-01-01. */
export function openRows(rows: readonly Row[], field: string, today: string): Row[] {
  return rows.filter((r) => {
    const v = r[field];
    if (v === null || v === undefined || v === "") return true;
    const day = String(v).slice(0, 10);
    return day === "1900-01-01" || day.startsWith("2154") || day.startsWith("9999") || day >= today;
  });
}

export function readingItems(defs: readonly ModuleDef[] = MODULES, floors?: readonly string[]): { module: ModuleDef["id"]; step: string; item?: string }[] {
  const out: { module: ModuleDef["id"]; step: string; item?: string; rank: number; order: number }[] = [];
  for (const d of defs.filter((x) => x.available)) {
    d.steps.forEach((s, order) => {
      // With neither a list nor a name D365 would know, there is nothing to ask for: the item is by hand.
      if (s.kind !== "entity" || (!s.entity.set && !ENTITY_NAME.test(s.entity.public ?? ""))) return;
      const floor = floorOf(s, d.id);
      if (!floorAvailable(FLOOR_BY_ID[floor], defs) || (floors && !floors.includes(floor))) return;
      out.push({ module: d.id, step: s.id, rank: floorRank(floor), order });
    });
    for (const a of assistItems(d)) {
      const floor = floorOf(a.step, d.id);
      if (a.assist.read && floorAvailable(FLOOR_BY_ID[floor], defs) && (!floors || floors.includes(floor))) out.push({ module: d.id, step: a.step.id, item: a.item, rank: floorRank(floor), order: d.steps.indexOf(a.step) });
    }
  }
  return out.sort((a, b) => a.rank - b.rank || a.order - b.order).map(({ module, step, item }) => ({ module, step, ...(item ? { item } : {}) }));
}

const contextJob = (project: ProjectRow): NewJob => ({ project_id: project.id, kind: "evidence", worker: "server", state: { module: BUILD, step: "context", context: true } as RState });

/** A reading of these floors holds an item D365 numbers: who the connection writes as is read with it. */
function readsContext(defs: readonly ModuleDef[], floors?: readonly string[]): boolean {
  return defs.filter((d) => d.available).some((d) => d.steps.some((s) => s.kind === "entity" && !!s.entity.numbered && floorAvailable(FLOOR_BY_ID[floorOf(s, d.id)], defs) && (!floors || floors.includes(floorOf(s, d.id)))));
}

/** Reads only who the connection writes as and in which company: the "read again" of the company check. */
export async function planContextRead(store: Store, modules: ModuleStore, project: ProjectRow, at: string): Promise<void> {
  const open = (await store.jobs(project.id, { status: ["queued", "leased"] })).filter((j) => j.kind === "evidence" && (j.state as RState | null)?.context);
  for (const j of open) await store.finishJob(j.id, { status: "stopped" });
  await touchReading(modules, project.id, (r) => ({ ...r, lists: r.lists + 1 }), at);
  await store.addJobs([contextJob(project)]);
}

/** Plans the jobs of a reading: every list, bottom floor first. Whatever is still waiting of an earlier reading stops. `again` also reads the field lists once more. */
export async function planReading(store: Store, modules: ModuleStore, project: ProjectRow, o: { again?: boolean; at: string; defs?: readonly ModuleDef[]; floors?: readonly string[] }): Promise<number> {
  const open = (await store.jobs(project.id, { status: ["queued", "leased"] })).filter((j) => j.kind === "evidence");
  for (const j of open) await store.finishJob(j.id, { status: "stopped" });
  const defs = o.defs ?? defsFor(project);
  const items = readingItems(defs, o.floors);
  const jobs: NewJob[] = items.map((i) => ({ project_id: project.id, kind: "evidence", worker: "server", state: { module: i.module, step: i.step, ...(i.item ? { item: i.item } : {}), phase: "fields", ...(o.again ? { reset: true } : {}) } as RState }));
  if (readsContext(defs, o.floors)) jobs.push(contextJob(project));
  await touchReading(modules, project.id, () => ({ at: o.at, lists: jobs.length, done: 0, waiting_until: null, failed: 0, message: null }), o.at);
  if (jobs.length) await store.addJobs(jobs);
  return jobs.length;
}
