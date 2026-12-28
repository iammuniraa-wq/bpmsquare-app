import type { ProjectRow, SystemRole, SystemRow, TargetFacts } from "../contract";
import { allProbes, LEVELS, LEVEL_BY_ID, levelRows, levelStatus, lockReason, prereqBlock, prereqRows, type CheckRow, type LevelId, type LevelStatus } from "../modules/build";
import { MODULES } from "../modules/defs";
import { summarise, loadGate } from "../modules/engine";
import type { ModuleStore } from "../modules/store";
import type { ModuleDef } from "../modules/types";
import type { ModuleCard } from "../modules/views";
import type { ApiDeps } from "./deps";
import { ApiError, cut, readJson } from "./http";
import { assertOpen, projectOf } from "./guard";
import { contextOf, modulesOf } from "./modules";

// The build order of a project: the prerequisites of its D365 target and the levels a module sits on, bottom up. Everything read from D365 is read
// only; what the last check found is kept (module "build", step "check") so a screen does not have to read D365 again.

export type LevelView = {
  id: LevelId; label: string; note: string; status: LevelStatus; rows: CheckRow[]; marked: boolean;
  /** Why this level may not be pushed yet; null = it may. */
  lock: string | null;
  modules: { id: string; label: string; available: boolean; state: ModuleCard["state"] }[];
};
export type BuildView = {
  connected: boolean; read_at: string | null; prereqs: CheckRow[];
  /** Why nothing may be pushed (a prerequisite D365 does not have). Null = go on. */
  block: string | null;
  levels: LevelView[];
};

export const BUILD = "build";
const levelStep = (id: string): string => `lvl:${id}`;

/** The companies the work goes to: those the project moves, or the targets of a copy. */
async function targets(deps: ApiDeps, p: ProjectRow): Promise<{ code: string; name: string; currency: string | null }[]> {
  const t = p.options.copy_targets;
  if (t?.length) return t.map((x) => ({ code: x.code, name: x.name, currency: x.currency }));
  return (await deps.store.companies(p.id)).filter((c) => c.mode !== "skip").map((c) => ({ code: c.new_code, name: c.new_name, currency: c.new_currency ?? c.old_currency }));
}

async function targetSystem(deps: ApiDeps, p: ProjectRow): Promise<SystemRow | null> {
  const role: SystemRole = p.stage === "signed_off" ? "target_live" : "target_test";
  const all = await deps.store.systems(p.id);
  return all.find((s) => s.role === role) ?? all.find((s) => s.role === "target_test") ?? null;
}

async function cards(deps: ApiDeps, p: ProjectRow, store: ModuleStore): Promise<Map<string, ModuleCard["state"]>> {
  const out = new Map<string, ModuleCard["state"]>();
  for (const def of MODULES) {
    if (!def.available) { out.set(def.id, "planned"); continue; }
    const ctx = await contextOf(deps, p, def, store);
    const sum = summarise(def, ctx, ctx.rows);
    const gate = loadGate(def, ctx, ctx.rows);
    const started = sum.done > 0 || sum.from_doc + sum.from_data > 0 || ctx.rows.size > 0;
    out.set(def.id, sum.needed > 0 && sum.done === sum.needed ? "done" : gate.ok ? "ready" : started ? "in_progress" : "not_started");
  }
  return out;
}

/** A level is done by its modules when every module that was started is done. A module nobody started (fixed assets beside receivables) does not hold it open. */
export function doneByModules(mods: readonly Pick<ModuleDef, "id" | "available">[], states: ReadonlyMap<string, ModuleCard["state"]>): boolean {
  const live = mods.filter((m) => m.available && states.get(m.id) !== "not_started");
  return live.length > 0 && live.every((m) => states.get(m.id) === "done");
}

export async function buildView(deps: ApiDeps, p: ProjectRow): Promise<BuildView> {
  const store = modulesOf(deps);
  const [saved, marks, states, system] = await Promise.all([store.step(p.id, BUILD, "check"), store.steps(p.id, BUILD), cards(deps, p, store), targetSystem(deps, p)]);
  const connected = !!system && system.status === "ok";
  const check = saved?.extra.check ?? null;
  // Without a check the prerequisites show only a missing connection; D365 is read when the user asks.
  const prereqs = check?.rows ?? (connected ? [] : [{ id: "connection", label: "Connection to D365", state: "missing" as const, detail: system ? system.message ?? "The connection is not tested" : "No new system is connected" }]);
  const block = prereqBlock(connected ? (check ? check.rows : null) : prereqs);
  const prereqsOk = !!check && !check.rows.some((r) => r.state === "missing");
  const order: { id: LevelId; label: string; done: boolean }[] = [];
  const levels: LevelView[] = LEVELS.map((l) => {
    const marked = marks.find((m) => m.step === levelStep(l.id))?.status === "done";
    const mods = MODULES.filter((m) => l.modules.includes(m.id));
    const built = mods.some((m) => m.available);
    const byModules = doneByModules(mods, states);
    const rows = check?.levels[l.id] ?? l.probes.map((x): CheckRow => ({ id: x.id, label: x.label, state: "unread", detail: "Not read yet" }));
    const status = levelStatus(l, rows, { marked: marked || byModules, built, prereqsOk });
    order.push({ id: l.id, label: l.label, done: status === "done" });
    return { id: l.id, label: l.label, note: l.note, status, rows, marked, lock: null, modules: mods.map((m) => ({ id: m.id, label: m.label, available: m.available, state: states.get(m.id) ?? "planned" })) };
  });
  for (const l of levels) l.lock = lockReason(order, l.id);
  return { connected, read_at: check?.at ?? null, prereqs, block, levels };
}

export async function getBuild(deps: ApiDeps, id: string): Promise<BuildView> {
  return buildView(deps, await projectOf(deps.store, id));
}

/** Reads the target (read only) and keeps what it said. */
export async function checkBuild(deps: ApiDeps, id: string): Promise<BuildView> {
  const p = await projectOf(deps.store, id);
  assertOpen(p);
  const store = modulesOf(deps);
  const system = await targetSystem(deps, p);
  const adapter = deps.runner.targets[p.target_type];
  const cos = await targets(deps, p);
  const sequences = [...new Set(MODULES.filter((m) => m.available).flatMap((m) => m.sequences))];
  let facts: TargetFacts | null = null;
  let note: string | null = null;
  const connected = !!system && system.status === "ok" && !!system.secrets;
  if (!system) note = "No new system is connected";
  else if (!connected) note = "The connection is not tested. Test it first";
  else if (!adapter.facts) note = "This new system cannot be read for the check";
  else {
    try {
      const client = await deps.runner.client(system);
      facts = await adapter.facts(client, { companies: cos.map((c) => c.code), probes: allProbes(), sequences });
    } catch (e) {
      note = cut((e as Error).message || "D365 could not be read");
    }
  }
  const rows = prereqRows({
    connected: connected && !!adapter.facts, connectionNote: note, companies: cos.map((c) => ({ code: c.code, name: c.name, currency: c.currency, created: false })),
    facts, sequences, dimensionOrder: p.options.dimension_order ?? null,
  });
  const codes = cos.map((c) => c.code);
  const levels: Record<string, CheckRow[]> = {};
  for (const l of LEVELS) levels[l.id] = levelRows(LEVEL_BY_ID[l.id], facts, codes);
  await store.saveStep(p.id, BUILD, "check", { extra: { check: { at: deps.now().toISOString(), rows, levels } } });
  return buildView(deps, p);
}

/** "Done in D365": the user says a level is finished, for a level the cockpit cannot read. */
export async function markLevel(deps: ApiDeps, id: string, level: string | undefined, request: Request): Promise<BuildView> {
  const p = await projectOf(deps.store, id);
  assertOpen(p);
  if (!LEVELS.some((l) => l.id === level)) throw new ApiError(404, "Level not found");
  const done = (await readJson(request)).done === true;
  await modulesOf(deps).saveStep(p.id, BUILD, levelStep(level as string), { status: done ? "done" : "todo", done_by: done ? deps.userId : null, done_at: done ? deps.now().toISOString() : null });
  return buildView(deps, p);
}
