import type { JobRow, OnlineClient, RunRow, Scalar, TargetAdapter, WriteTarget } from "../contract";
import { OnlineError } from "../contract";
import { loadBuilding, systemOf, type Built } from "../modules/buildInput";
import { scopeOf } from "../modules/copy";
import { compareOne, writesOf, type Row } from "../modules/compare";
import { MODULE_BY_ID } from "../modules/defs";
import { fieldsOf } from "../modules/entity";
import { compareFields, keepOf, keysOfStep } from "../modules/plan";
import { classify } from "../modules/refusals";
import type { ModuleStore } from "../modules/store";
import type { ModuleDef, PushState, RefusedRecord, StepDef, StepExtra } from "../modules/types";
import { paced } from "../online/pace";
import { readList } from "./lists";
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
const RETRY_WAIT_MS = 15_000;
const EXISTS = /already exist|duplicate|exists already|record already/i;

const need = <T>(v: T | null | undefined, why: string): T => {
  if (v === null || v === undefined) throw new StepError(why, "plan");
  return v;
};

type Plan = { target: WriteTarget; inserts: Row[]; updates: { row: Row; fields: string[] }[]; planned: Row[]; shape: "list" | "one"; extra: number; step: EntityStep; def: ModuleDef; company: string; system: "test" | "live" };

/** What to send, from the picture and the reading the check phase stored. The order is stable, so a cursor into it survives a new step. */
export function planWrites(b: Built, module: string, stepId: string, company: string): Plan | "skip" {
  const def = need(MODULE_BY_ID[module as keyof typeof MODULE_BY_ID] as ModuleDef | undefined, "This list is not part of the module");
  const step = def.steps.find((s) => s.id === stepId);
  if (!step || step.kind !== "entity") throw new StepError("This list is not part of the module", "plan");
  const id = `${module}:${stepId}`;
  const item = b.picture.items.find((i) => i.id === id && i.company === company);
  if (!item || !["ready", "loading", "refused", "loaded"].includes(item.state) || !item.plan?.source) return "skip";
  const row = b.steps.get(id);
  const fields = fieldsOf(step, row?.model ?? null);
  const keys = keysOfStep(step, fields);
  const set = need(row?.extra.set ?? step.entity.set ?? null, "The list of this item is not known");
  const hasCo = row?.model?.length ? row.model.some((f) => f.name.toLowerCase() === "dataareaid") : null;
  const scope = scopeOf(step.entity, row?.model ?? null, hasCo);
  const target: WriteTarget = { set, keys, scope };
  const keep = keepOf(b.picture.effects, id, company);
  const common = { target, step, def, company, system: b.system, planned: item.plan.rows };
  if (item.one) {
    const cf = compareFields(step, fields, item.plan.rows);
    const c = compareOne(item.plan.rows[0] ?? null, b.input.evidence[id]?.there[company]?.[0] ?? null, cf);
    const fill = [...c.fill, ...(keep === "plan" ? c.differs : [])];
    return { ...common, shape: "one", inserts: [], updates: item.plan.rows[0] && fill.length ? [{ row: item.plan.rows[0], fields: fill }] : [], extra: 0 };
  }
  const w = writesOf(item.compared ?? { rows: [], extra: [], counts: { new: 0, same: 0, differs: 0, extra: 0 } }, () => keep);
  const byKey = new Map((item.compared?.rows ?? []).map((r) => [r.key, r.row]));
  return { ...common, shape: "list", inserts: w.insert, updates: w.update.map((u) => ({ row: byKey.get(u.key) ?? u.row, fields: u.fields })), extra: item.compared?.extra.length ?? 0 };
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

const pushKey = (company: string, system: "test" | "live"): string => (system === "live" ? `live:${company}` : company);

async function savePush(modules: ModuleStore, projectId: string, module: string, step: string, key: string, push: PushState, mut?: (e: StepExtra) => StepExtra): Promise<void> {
  const row = await modules.step(projectId, module, step);
  const extra: StepExtra = { ...(row?.extra ?? {}), pushes: { ...(row?.extra.pushes ?? {}), [key]: push } };
  await modules.saveStep(projectId, module, step, { extra: mut ? mut(extra) : extra });
}

async function stopRun(t: Tick, run: RunRow | null, message: string): Promise<void> {
  if (!run) return;
  await t.store.updateRun(run.id, { status: "stopped", finished_at: t.deps.now().toISOString(), message });
  await t.store.stopJobs(t.project.id, run.id);
}

const retryAfterMs = (e: OnlineError): number => (e.retryAfter ?? DEFAULT_WAIT_S) * 1000;
const recent = (e: unknown): e is OnlineError => e instanceof OnlineError && (e.status === 408 || e.status >= 500 || e.retryable);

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
  const label = (): string => (MODULE_BY_ID[module as keyof typeof MODULE_BY_ID] as ModuleDef | undefined)?.steps.find((s) => s.id === stepId)?.label ?? stepId;

  try {
    if (phase === "check") {
      const b0 = await fresh();
      const first = planWrites(b0, module, stepId, company);
      if (first === "skip") return { done: true };
      const client = await clientOf(t, run);
      const rows = await readList(adapter, client, { set: first.target.set, scope: first.target.scope, company, select: fieldsOf(first.step, b0.steps.get(`${module}:${stepId}`)?.model ?? null).map((f) => f.name) });
      if (rows === null) throw new StepError(`D365 did not give the list "${label()}"`, "plan");
      await modules.putThere(t.project.id, module, stepId, `${system}:${company}`, rows);
      const plan = planWrites(await fresh(), module, stepId, company);
      if (plan === "skip") return { done: true };
      return { done: false, state: { ...state, phase: "write", done: 0, sent: 0, updated: 0, already: 0, refused: [], refused_count: 0, total: plan.inserts.length + plan.updates.length } };
    }

    const b = await fresh();
    const plan = planWrites(b, module, stepId, company);
    if (plan === "skip") return { done: true };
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
        if (refused.length < MAX_REFUSED_KEPT) refused.push({ key: r.key, status: r.status, message: r.message.slice(0, 300), kind: classify({ key: r.key, status: r.status, message: r.message }) });
        done += 1;
        return finishRefused(t, run, modules, { module, step: stepId, company, system, label: label(), sent, updated, already, refused, refusedCount, dropped: [...dropped], at: t.deps.now().toISOString() });
      }
      if (done < all.length) return { done: false, state: carry("write") };
      return { done: false, state: { ...carry("readback"), done: 0, found: [] } };
    }

    // readback
    const planned = plan.planned;
    const found = new Set<string>(state.found ?? []);
    const cursor = state.done ?? 0;
    if (plan.shape === "one") {
      const there = await readList(adapter, client, { set: plan.target.set, scope: plan.target.scope, company, select: fieldsOf(plan.step, b.steps.get(`${module}:${stepId}`)?.model ?? null).map((f) => f.name) });
      const row = there?.[0] ?? null;
      const c = compareOne(planned[0] ?? null, row, compareFields(plan.step, fieldsOf(plan.step, b.steps.get(`${module}:${stepId}`)?.model ?? null), planned));
      const ok = !!row && c.fill.length === 0;
      return closeItem(t, run, modules, { module, step: stepId, company, system, sent: state.sent ?? 0, updated: state.updated ?? 0, already: state.already ?? 0, missing: ok ? 0 : 1, left: 0, dropped: state.dropped ?? [], label: label(), wroteSomething: (state.sent ?? 0) + (state.updated ?? 0) > 0 });
    }
    const slice = planned.slice(cursor, cursor + READ_PER_STEP);
    if (slice.length) for (const k of await writer.keys(client, plan.target, slice, company)) found.add(k);
    if (cursor + READ_PER_STEP < planned.length) return { done: false, state: { ...state, phase: "readback", done: cursor + READ_PER_STEP, found: [...found] } };
    const missing = planned.filter((r) => !found.has(plan.target.keys.map((k) => String(r[k] ?? "").toLowerCase()).join("|"))).length;
    return closeItem(t, run, modules, { module, step: stepId, company, system, sent: state.sent ?? 0, updated: state.updated ?? 0, already: state.already ?? 0, missing, left: plan.extra, dropped: state.dropped ?? [], label: label(), wroteSomething: (state.sent ?? 0) + (state.updated ?? 0) > 0 });
  } catch (e) {
    if (e instanceof OnlineError && e.status === 429) return { done: false, state, waitMs: retryAfterMs(e) };
    throw e;
  }
}

type Close = { module: string; step: string; company: string; system: "test" | "live"; label: string; sent: number; updated: number; already: number; missing: number; left: number; dropped: string[]; wroteSomething: boolean };

async function closeItem(t: Tick, run: RunRow | null, modules: ModuleStore, c: Close): Promise<StepResult> {
  const at = t.deps.now().toISOString();
  const ok = c.missing === 0;
  const push: PushState = {
    ticket: null, company: c.company, at, state: ok ? "done" : "failed", system: c.system, sent: c.sent, already: c.already, updated: c.updated, left_alone: c.left,
    read_back_at: ok ? at : null, dropped: c.dropped, message: ok ? null : `${c.missing} ${c.missing === 1 ? "record was" : "records were"} not found in D365 after writing`,
  };
  await savePush(modules, t.project.id, c.module, c.step, pushKey(c.company, c.system), push, (e) => (c.wroteSomething && ok ? { ...e, proof: { writable: true, how: c.sent > 0 ? "insert" : "update", at, message: null } } : e));
  if (!ok) await stopRun(t, run, `Stopped at ${c.label}: ${push.message}`);
  return { done: true };
}

async function finishRefused(t: Tick, run: RunRow | null, modules: ModuleStore, c: { module: string; step: string; company: string; system: "test" | "live"; label: string; sent: number; updated: number; already: number; refused: RefusedRecord[]; refusedCount: number; dropped: string[]; at: string }): Promise<StepResult> {
  const kinds = c.refused.map((r) => r.kind);
  const notWritable = kinds.length > 0 && kinds.every((k) => k === "not_writable");
  const push: PushState = {
    ticket: null, company: c.company, at: c.at, state: "failed", system: c.system, sent: c.sent, already: c.already, updated: c.updated, refused: c.refused, refused_count: c.refusedCount,
    read_back_at: null, dropped: c.dropped, message: `${c.refusedCount} ${c.refusedCount === 1 ? "record was" : "records were"} refused`,
  };
  await savePush(modules, t.project.id, c.module, c.step, pushKey(c.company, c.system), push, (e) => (notWritable ? { ...e, proof: { writable: false, how: "insert", at: c.at, message: c.refused[0]?.message.slice(0, 200) ?? null } } : e));
  // A list D365 cannot write becomes an item to check; every other refusal stops the load at this item.
  if (!notWritable) await stopRun(t, run, `Stopped at ${c.label}: ${push.message}`);
  return { done: true };
}

export type { Scalar };
