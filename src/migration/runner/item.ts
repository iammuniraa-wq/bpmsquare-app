import type { JobRow, OnlineClient, RunRow, Scalar, TargetAdapter, WriteTarget } from "../contract";
import { OnlineError } from "../contract";
import { loadBuilding, type Built } from "../modules/buildInput";
import { hasCompanyOf, scopeOf } from "../modules/copy";
import { compareOne, compareToTarget, writesOf, type Row } from "../modules/compare";
import { defsFor } from "../modules/copyDefs";
import { fieldsOf } from "../modules/entity";
import { compareFields, keepOf, keysOfStep } from "../modules/plan";
import { classify, keptRefusal, mayExplain, plainError } from "../modules/refusals";
import type { ItemState } from "../modules/state";
import type { ModuleStore } from "../modules/store";
import type { ModuleDef, PushState, RefusedRecord, StepDef, StepExtra } from "../modules/types";
import { paced } from "../online/pace";
import { explainRefusal } from "../modules/buildingAi";
import { readList } from "./lists";
import { pushKey, savePush } from "./pushes";
import type { RState, StepResult, Tick } from "./util";
import { DEFAULT_WAIT_S, StepError, targetRole } from "./util";

// One set-up list written to one company (section 8.2 of docs/design/migration-2050.md), in phases that each resume where they stopped:
//   check    reads what the company holds now and works out what to send; nothing is written without this.
//   write    sends records one at a time, a few per step. A refusal stops the item.
//   readback reads the keys back; only that decides "loaded".
// Never touches a record the plan does not name (records D365 holds that the plan lacks are left alone).

type EntityStep = Extract<StepDef, { kind: "entity" }>;
export const WRITE_PER_STEP = 15;
export const READ_PER_STEP = 60;
export const MAX_REFUSED_KEPT = 50;
/** A load stops at an item after this many refused records, so a hundred bad records do not mean a hundred requests. */
export const MAX_REFUSED_BEFORE_STOP = 25;
const SILENT_STATES: readonly ItemState[] = ["off", "na", "shared", "hand", "checked", "wait"];
const RETRY_WAIT_MS = 15_000;
const EXISTS = /already exist|duplicate|exists already|record already/i;

const need = <T>(v: T | null | undefined, why: string): T => {
  if (v === null || v === undefined) throw new StepError(why, "plan");
  return v;
};

type Plan = { target: WriteTarget; /** Keys (or, for a single record, fields) that differ and stay as D365 has them, by decision. */ kept: string[]; inserts: Row[]; updates: { row: Row; fields: string[] }[]; planned: Row[]; shape: "list" | "one"; extra: number; step: EntityStep; def: ModuleDef; company: string; system: "test" | "live" };

/** What to send, from the picture and the reading the check phase stored. The order is stable, so a cursor into it survives a new step. */
export function planWrites(b: Built, module: string, stepId: string, company: string): Plan | "skip" {
  const def = need(defsFor(b.project).find((m) => m.id === module), "This list is not part of the module");
  const step = def.steps.find((s) => s.id === stepId);
  if (!step || step.kind !== "entity") throw new StepError("This list is not part of the module", "plan");
  const id = `${module}:${stepId}`;
  const item = b.picture.items.find((i) => i.id === id && i.company === company);
  if (!item || !["ready", "loading", "refused", "loaded"].includes(item.state) || !item.plan?.source) return "skip";
  const row = b.steps.get(id);
  const fields = fieldsOf(step, row?.model ?? null);
  const keys = keysOfStep(step, fields);
  const set = need(row?.extra.set ?? step.entity.set ?? null, "The list of this item is not known");
  const hasCo = hasCompanyOf(row);
  const scope = scopeOf(step.entity, row?.model ?? null, hasCo);
  const target: WriteTarget = { set, keys, scope };
  const keep = keepOf(b.picture.effects, id, company);
  const common = { target, step, def, company, system: b.system, planned: item.plan.rows };
  if (item.one) {
    const cf = compareFields(step, fields, item.plan.rows);
    const c = compareOne(item.plan.rows[0] ?? null, b.input.evidence[id]?.there[company]?.[0] ?? null, cf);
    const fill = [...c.fill, ...(keep === "plan" ? c.differs : [])];
    return { ...common, shape: "one", kept: keep === "d365" ? c.differs : [], inserts: [], updates: item.plan.rows[0] && fill.length ? [{ row: item.plan.rows[0], fields: fill }] : [], extra: 0 };
  }
  const w = writesOf(item.compared ?? { rows: [], extra: [], counts: { new: 0, same: 0, differs: 0, extra: 0 } }, () => keep, { updateOnly: !!step.entity.updateOnly });
  const byKey = new Map((item.compared?.rows ?? []).map((r) => [r.key, r.row]));
  const kept = keep === "d365" ? (item.compared?.rows ?? []).filter((r) => r.state === "differs").map((r) => r.key) : [];
  return { ...common, shape: "list", kept, inserts: w.insert, updates: w.update.map((u) => ({ row: byKey.get(u.key) ?? u.row, fields: u.fields })), extra: item.compared?.extra.length ?? 0 };
}

/** Why an item that is no longer ready must stop the run. null = it is legitimately not loaded (off, shared, by hand, checked) and the job passes silently. */
export function whyStopped(b: Built, module: string, stepId: string, company: string): string | null {
  const id = `${module}:${stepId}`;
  const item = b.picture.items.find((i) => i.id === id && i.company === company);
  if (!item || SILENT_STATES.includes(item.state)) return null;
  if (item.state === "unread") return "D365 did not give this list";
  // A running item shows as loading, so a difference that now needs a decision is read from its records, not from its state.
  const decided = b.picture.effects.some((e) => e.do === "keep" && e.item === id && e.company === company);
  const differs = (item.compared?.counts.differs ?? 0) + (item.one?.differs.length ?? 0);
  if (item.state === "asks" || (differs > 0 && !decided) || (item.plan?.problems.length ?? 0) > 0) return "D365 shows something new that needs an answer first";
  return null;
}

const modulesOf = (t: Tick): ModuleStore => need(t.deps.modules, "The module store is not available here");

async function clientOf(t: Tick, run: RunRow | null): Promise<OnlineClient> {
  const role = targetRole(run);
  const system = (await t.store.systems(t.project.id)).find((s) => s.role === role);
  if (!system || system.status !== "ok") throw new StepError("The new system is not connected", "not_connected");
  const inner = await t.deps.client(system, { retryOn429: false });
  // One pacer for the whole job: the clients of a tick are made once per role.
  return paced(inner).client;
}

async function stopRun(t: Tick, run: RunRow | null, message: string): Promise<void> {
  if (!run) return;
  await t.store.updateRun(run.id, { status: "stopped", finished_at: t.deps.now().toISOString(), message });
  await t.store.stopJobs(t.project.id, run.id);
}

const retryAfterMs = (e: OnlineError): number => (e.retryAfter ?? DEFAULT_WAIT_S) * 1000;
const recent = (e: unknown): e is OnlineError => e instanceof OnlineError && (e.status === 408 || e.status >= 500 || e.retryable);

/** The job ends without work. When the item has only become not-ready (a new difference to decide), the run stops here so its card shows. */
async function passOrStop(t: Tick, run: RunRow | null, b: Built, module: string, step: string, company: string, label: string): Promise<StepResult> {
  const why = whyStopped(b, module, step, company);
  if (why) await stopRun(t, run, `Stopped at ${label}: ${why}`);
  return { done: true };
}

export async function itemStep(t: Tick, job: JobRow, run: RunRow | null): Promise<StepResult> {
  const state: RState = job.state ?? {};
  const module = need(state.module, "No list named");
  const stepId = need(state.step, "No list named");
  const company = need(job.company, "No company named");
  const modules = modulesOf(t);
  const phase = state.phase === "write" || state.phase === "readback" ? state.phase : "check";
  const adapter: TargetAdapter = t.deps.targets[t.project.target_type];
  const writer = need(adapter.writer, "This system cannot be written record by record");
  const system = run?.kind === "final" ? "live" : "test";
  const fresh = async (): Promise<Built> => loadBuilding({ store: t.store, modules, now: t.deps.now }, (await t.store.project(t.project.id)) ?? t.project);
  const label = (): string => defsFor(t.project).find((m) => m.id === module)?.steps.find((s) => s.id === stepId)?.label ?? stepId;
  const selectOf = (step: EntityStep, b: Built): string[] => fieldsOf(step, b.steps.get(`${module}:${stepId}`)?.model ?? null).map((f) => f.name);
  const defStep = defsFor(t.project).find((m) => m.id === module)?.steps.find((s) => s.id === stepId);
  const entityOf = defStep?.kind === "entity" ? defStep : undefined;

  try {
    if (phase === "check") {
      const b0 = await fresh();
      const first = planWrites(b0, module, stepId, company);
      if (first === "skip") return passOrStop(t, run, b0, module, stepId, company, label());
      const client = await clientOf(t, run);
      const rows = await readList(adapter, client, { set: first.target.set, scope: first.target.scope, company, select: selectOf(first.step, b0) });
      if (rows === null) throw new StepError(`D365 did not give the list "${label()}"`, "plan");
      await modules.putThere(t.project.id, module, stepId, `${system}:${company}`, rows);
      const b1 = await fresh();
      const plan = whyStopped(b1, module, stepId, company) ? "skip" : planWrites(b1, module, stepId, company);
      if (plan === "skip") return passOrStop(t, run, b1, module, stepId, company, label());
      return { done: false, state: { ...state, phase: "write", done: 0, sent: 0, updated: 0, already: 0, refused: [], refused_count: 0, total: plan.inserts.length + plan.updates.length } };
    }

    const b = await fresh();
    const plan = planWrites(b, module, stepId, company);
    if (plan === "skip") return passOrStop(t, run, b, module, stepId, company, label());
    const client = await clientOf(t, run);

    if (phase === "write") {
      const all = [...plan.inserts.map((row) => ({ row, fields: null as string[] | null })), ...plan.updates.map((u) => ({ row: u.row, fields: u.fields as string[] | null }))];
      let done = state.done ?? 0;
      let sent = state.sent ?? 0;
      let updated = state.updated ?? 0;
      let already = state.already ?? 0;
      const refused: RefusedRecord[] = [...(state.refused ?? [])];
      let refusedCount = state.refused_count ?? 0;
      const dropped = new Set<string>(state.dropped ?? []);
      const carry = (to: "write" | "readback"): RState => ({ ...state, phase: to, done, sent, updated, already, refused, refused_count: refusedCount, dropped: [...dropped] });
      const closing = (): Promise<StepResult> => finishRefused(t, run, modules, { module, step: stepId, company, system, label: label(), sent, updated, already, refused, refusedCount, dropped: [...dropped], at: t.deps.now().toISOString() });
      const stop = Math.min(all.length, done + WRITE_PER_STEP);
      for (; done < stop; done += 1) {
        const rec = all[done];
        let r;
        try {
          r = rec.fields ? await writer.update(client, plan.target, rec.row, rec.fields, company) : await writer.insert(client, plan.target, rec.row, company);
        } catch (e) {
          if (e instanceof OnlineError && e.status === 429) return { done: false, state: carry("write"), waitMs: retryAfterMs(e) };
          if (!recent(e)) throw e;
          // The answer may have been lost on the way: ask what D365 holds before sending this record again.
          let held: Set<string>;
          try {
            held = await writer.keys(client, plan.target, [rec.row], company);
          } catch (e2) {
            if (e2 instanceof OnlineError && e2.status === 429) return { done: false, state: carry("write"), waitMs: retryAfterMs(e2) };
            return { done: false, state: carry("write"), waitMs: RETRY_WAIT_MS };
          }
          const key = plan.target.keys.map((k) => String(rec.row[k] ?? "").toLowerCase()).join("|");
          if (!rec.fields && held.has(key)) {
            already += 1;
            continue;
          }
          return { done: false, state: carry("write"), waitMs: RETRY_WAIT_MS };
        }
        for (const d of r.dropped) dropped.add(d);
        if (r.ok) {
          if (rec.fields) updated += 1;
          else sent += 1;
          continue;
        }
        if (!rec.fields && EXISTS.test(r.message)) {
          already += 1;
          continue;
        }
        refusedCount += 1;
        const kept = keptRefusal(plan.step, r);
        const kind = kept.kind;
        if (refused.length < MAX_REFUSED_KEPT) refused.push(kept);
        // The next records of the item are still sent, so one card can name them all. Only a list that cannot be written, missing rights, or too many refusals end it here.
        if (kind === "not_writable" || kind === "rights" || refusedCount >= MAX_REFUSED_BEFORE_STOP) {
          done += 1;
          return closing();
        }
      }
      if (done < all.length) return { done: false, state: carry("write") };
      if (refusedCount > 0) return closing();
      return { done: false, state: { ...carry("readback"), done: 0, found: [] } };
    }

    // readback: the list is read again with the compared fields; only this decides "loaded" (8.3 step 4).
    const planned = plan.planned;
    const fields = fieldsOf(plan.step, b.steps.get(`${module}:${stepId}`)?.model ?? null);
    const there = await readList(adapter, client, { set: plan.target.set, scope: plan.target.scope, company, select: selectOf(plan.step, b) });
    if (there === null) throw new StepError(`D365 did not give the list "${label()}"`, "plan");
    await modules.putThere(t.project.id, module, stepId, `${system}:${company}`, there);
    const problems: RefusedRecord[] = [];
    const problem = (key: string, message: string): number => problems.push({ key, status: 200, message, kind: "unknown" });
    if (plan.shape === "one") {
      const c = compareOne(planned[0] ?? null, there[0] ?? null, compareFields(plan.step, fields, planned));
      const other = [...c.fill, ...c.differs.filter((f) => !plan.kept.includes(f))];
      if (planned[0] && !there[0]) problem(label(), NOT_FOUND);
      else if (planned[0] && other.length) problem(label(), `${OTHER_VALUES}: ${other.join(", ")}`);
    } else {
      const c = compareToTarget(planned, there, plan.target.keys, compareFields(plan.step, fields, planned));
      for (const r of c.rows) {
        if (r.state === "new") problem(r.key, NOT_FOUND);
        else if (r.state === "differs" && !plan.kept.includes(r.key)) problem(r.key, `${OTHER_VALUES}: ${r.differs.join(", ")}`);
      }
    }
    if (problems.length) {
      return finishRefused(t, run, modules, { module, step: stepId, company, system, label: label(), sent: state.sent ?? 0, updated: state.updated ?? 0, already: state.already ?? 0, refused: problems.slice(0, MAX_REFUSED_KEPT), refusedCount: problems.length, dropped: state.dropped ?? [], at: t.deps.now().toISOString() });
    }
    return closeItem(t, modules, { module, step: stepId, company, system, sent: state.sent ?? 0, updated: state.updated ?? 0, already: state.already ?? 0, left: plan.shape === "list" ? plan.extra : 0, dropped: state.dropped ?? [], wroteSomething: (state.sent ?? 0) + (state.updated ?? 0) > 0 });
  } catch (e) {
    if (e instanceof OnlineError && e.status === 429) return { done: false, state, waitMs: retryAfterMs(e) };
    throw entityOf ? plainError(entityOf, e) : e;
  }
}

const NOT_FOUND = "Written, but not found in D365";
const OTHER_VALUES = "Written, but D365 shows other values";

type Close = { module: string; step: string; company: string; system: "test" | "live"; sent: number; updated: number; already: number; left: number; dropped: string[]; wroteSomething: boolean };

async function closeItem(t: Tick, modules: ModuleStore, c: Close): Promise<StepResult> {
  const at = t.deps.now().toISOString();
  const push: PushState = {
    ticket: null, company: c.company, at, state: "done", system: c.system, sent: c.sent, already: c.already, updated: c.updated, left_alone: c.left,
    read_back_at: at, dropped: c.dropped, message: null,
  };
  await savePush(modules, t.project.id, c.module, c.step, pushKey(c.company, c.system), push, (e) => (c.wroteSomething ? { ...e, proof: { writable: true, how: c.sent > 0 ? "insert" : "update", at, message: null } } : e));
  return { done: true };
}

async function finishRefused(t: Tick, run: RunRow | null, modules: ModuleStore, c: { module: string; step: string; company: string; system: "test" | "live"; label: string; sent: number; updated: number; already: number; refused: RefusedRecord[]; refusedCount: number; dropped: string[]; at: string }): Promise<StepResult> {
  const kinds = c.refused.map((r) => r.kind);
  const notWritable = kinds.length > 0 && kinds.every((k) => k === "not_writable");
  const previous = (await modules.step(t.project.id, c.module, c.step))?.extra.pushes?.[pushKey(c.company, c.system)];
  const step = defsFor(t.project).find((m) => m.id === c.module)?.steps.find((s) => s.id === c.step);
  const unknown = !notWritable && c.refused.length > 0 && c.refused.every((r) => (r.kind ?? classify(r)) === "unknown") && mayExplain(step?.kind === "entity" ? step : undefined);
  const first = c.refused[0]?.message ?? "";
  // Asked once per stop. A failed question is not a problem: the card falls back to D365's own line.
  const explained = unknown && t.deps.ai ? (previous?.refused?.[0]?.message === first && previous.explained ? previous.explained : await explainRefusal(t.deps.ai, c.label, first)) : null;
  const push: PushState = {
    ticket: null, company: c.company, at: c.at, state: "failed", system: c.system, explained, sent: c.sent, already: c.already, updated: c.updated, refused: c.refused, refused_count: c.refusedCount,
    read_back_at: null, dropped: c.dropped, message: `${c.refusedCount} ${c.refusedCount === 1 ? "record was" : "records were"} refused`,
  };
  await savePush(modules, t.project.id, c.module, c.step, pushKey(c.company, c.system), push, (e) => (notWritable ? { ...e, proof: { writable: false, how: "insert", at: c.at, message: c.refused[0]?.message.slice(0, 200) ?? null } } : e));
  // A list D365 cannot write becomes an item to check; every other refusal stops the load at this item.
  if (!notWritable) await stopRun(t, run, `Stopped at ${c.label}: ${push.message}`);
  return { done: true };
}

export type { Scalar };
