import type { ObjectId, ProjectRow, RecordRow, Scalar, SystemRow } from "../contract";
import { applyFix, kindsOf, type Fix } from "../modules/corrections";
import { sharedWarning } from "../modules/copy";
import { openQuestions } from "../modules/engine";
import { fieldsOf, mapAndCheck, type Issue } from "../modules/entity";
import { compareRecords, summarise, toSend } from "../modules/existing";
import { nextPush, pushItems, pushLock, pushOfRow } from "../modules/push";
import type { ModuleStore } from "../modules/store";
import type { ModuleDef, PushState, StepDef } from "../modules/types";
import type { CorrectionStep, CorrectionsView, ExistsStep, ExistsView, IssueView, PushResult, PushView } from "../modules/views";
import type { ApiDeps } from "./deps";
import { buildView } from "./build";
import { ApiError, cut, oneOf, readJson, str } from "./http";
import { assertChangeable } from "./guard";
import { contextOf, load, moduleOf, moveOf, stepOf } from "./modules";

// The Corrections, In D365 and Push tabs of a module. Reading D365 is read only; the one thing that can write to it is a push, and a push is one
// item at a time, never anything the user did not press.

type EntityStep = Extract<StepDef, { kind: "entity" }>;
const SHOWN = 200;
const now = (deps: ApiDeps): string => deps.now().toISOString();

async function companiesOf(deps: ApiDeps, p: ProjectRow): Promise<string[]> {
  const t = p.options.copy_targets;
  if (t?.length) return t.map((x) => x.code);
  return (await deps.store.companies(p.id)).filter((c) => c.mode !== "skip").map((c) => c.new_code);
}
const pickCompany = (list: string[], wanted: unknown): string | null => (typeof wanted === "string" && list.includes(wanted) ? wanted : list[0] ?? null);

async function targetSystem(deps: ApiDeps, p: ProjectRow): Promise<SystemRow | null> {
  const all = await deps.store.systems(p.id);
  const live = p.stage === "signed_off" ? all.find((s) => s.role === "target_live" && s.status === "ok") : undefined;
  return live ?? all.find((s) => s.role === "target_test" && s.status === "ok") ?? null;
}

async function allRecords(deps: ApiDeps, projectId: string, object: ObjectId): Promise<RecordRow[]> {
  const out: RecordRow[] = [];
  let after: string | null = null;
  for (;;) {
    const page: RecordRow[] = await deps.store.records(projectId, { object, states: ["ready", "loaded", "waiting"], after, limit: 1000 });
    out.push(...page);
    if (page.length < 1000) return out;
    after = page[page.length - 1].id;
  }
}

// ---- corrections ----------------------------------------------------------------------------------------------------------------------

async function correctionsOf(deps: ApiDeps, p: ProjectRow, def: ModuleDef, store: ModuleStore): Promise<CorrectionsView> {
  const ctx = await contextOf(deps, p, def, store);
  const steps: CorrectionStep[] = [];
  for (const s of def.steps) {
    if (s.kind === "entity") {
      const row = ctx.rows.get(s.id);
      if (!row?.file_name || !row.mapping.length) continue;
      const fields = fieldsOf(s, row.model);
      const r = mapAndCheck(fields, row.mapping, await store.rows(p.id, def.id, s.id));
      if (!r.problems) continue;
      const fixable = new Set(row.mapping.filter((m) => m.source && (m.rule === "as_is" || m.rule === "map")).map((m) => m.field));
      const issues: IssueView[] = r.issues.slice(0, SHOWN).map((i: Issue) => ({ ...i, line: i.row + 2, fixable: fixable.has(i.field) }));
      steps.push({
        id: s.id, label: s.label, kind: "entity", rows: row.row_count, problems: r.problems,
        fields: fields.filter((f) => r.issues.some((i) => i.field === f.name)).map((f) => ({ name: f.name, label: f.label })),
        kinds: kindsOf(r.issues), issues, more: Math.max(0, r.issues.length - SHOWN), object: null,
        shared_warning: p.kind === "copy" ? sharedWarning(s.label, moveOf(s, ctx) === "shared", (p.options.copy_targets ?? []).map((t) => t.code)) : null,
      });
    } else if (s.kind === "object") {
      const o = ctx.objects.get(s.object);
      const problems = o ? o.failed + o.waiting : 0;
      if (!o || !problems) continue;
      steps.push({ id: s.id, label: s.label, kind: "object", rows: o.total, problems, fields: [], kinds: [], issues: [], more: 0, object: s.object, shared_warning: null });
    }
  }
  return { steps };
}

export async function getCorrections(deps: ApiDeps, id: string, moduleText: string | undefined): Promise<CorrectionsView> {
  const { p, def, store } = await moduleOf(deps, id, moduleText);
  return correctionsOf(deps, p, def, store);
}

export async function fixCorrection(deps: ApiDeps, id: string, moduleText: string | undefined, stepText: string | undefined, request: Request): Promise<CorrectionsView> {
  const { p, def, store } = await moduleOf(deps, id, moduleText);
  const step = stepOf(def, stepText);
  if (step.kind !== "entity") throw new ApiError(422, "This step is corrected on its own records screen");
  await assertChangeable(deps.store, p);
  const row = await store.step(p.id, def.id, step.id);
  if (!row?.file_name) throw new ApiError(422, "There is no file to correct");
  const b = await readJson(request);
  const field = str(b.field, "Field", { max: 60, required: true });
  const to = str(b.to, "Value", { max: 500 });
  const fix: Fix = typeof b.row === "number" && Number.isInteger(b.row) ? { field, to, row: b.row } : { field, to, from: str(b.from, "Wrong value", { max: 500 }) };
  const rows = await store.rows(p.id, def.id, step.id);
  const { issues } = mapAndCheck(fieldsOf(step, row.model), row.mapping, rows);
  const fixed = applyFix(rows, row.mapping, issues, fix);
  if ("error" in fixed) throw new ApiError(422, fixed.error);
  await store.putRows(p.id, def.id, step.id, { file_name: row.file_name, columns: row.columns, rows: fixed.rows });
  // The rows changed: what was checked and approved before is no longer what D365 would get. The mapping and the proposal stay.
  await store.saveStep(p.id, def.id, step.id, { mapping: row.mapping, proposal: row.proposal, extra: row.extra, model: row.model });
  const after = mapAndCheck(fieldsOf(step, row.model), row.mapping, fixed.rows);
  await store.saveStep(p.id, def.id, step.id, { checked: { ready: after.ready, problems: after.problems, at: now(deps), sample: after.sample } });
  await deps.audit({ id: p.id, label: p.name, action: "update", note: `${def.label} / ${step.label}: corrected ${fixed.changed} ${fixed.changed === 1 ? "row" : "rows"} of ${field}` });
  return correctionsOf(deps, p, def, store);
}

// ---- what D365 already has ------------------------------------------------------------------------------------------------------------

// UNVERIFIED for anything not named in targets/fo/read.ts: these three sets are the ones that file reads today.
const OBJECT_SETS: Partial<Record<ObjectId, { set: string; key: string }>> = {
  customers: { set: "CustomersV3", key: "CustomerAccount" },
  vendors: { set: "VendorsV2", key: "VendorAccountNumber" },
  items: { set: "ReleasedProductsV2", key: "ItemNumber" },
};

async function existsOfStep(deps: ApiDeps, p: ProjectRow, def: ModuleDef, store: ModuleStore, s: StepDef, company: string | null, client: Awaited<ReturnType<ApiDeps["runner"]["client"]>> | null): Promise<ExistsStep | null> {
  if (s.kind !== "entity" && s.kind !== "object") return null;
  const adapter = deps.runner.targets[p.target_type];
  const base = { id: s.id, label: s.label, kind: s.kind === "entity" ? "entity" as const : "object" as const, summary: null, rows: [], more: 0 };
  const unreadable = (note: string): ExistsStep => ({ ...base, state: "unreadable", note });
  if (!client || !adapter.records) return unreadable(client ? "This new system cannot be read for this" : "Connect the new system first");

  if (s.kind === "object") {
    const known = OBJECT_SETS[s.object];
    const recs = (await allRecords(deps, p.id, s.object)).filter((r) => r.new_key && (!company || r.new_company === company));
    if (!recs.length) return { ...base, state: "nofile", note: null };
    if (!known) return unreadable("Not compared with D365 yet for this item");
    const there = await adapter.records(client, { set: known.set, company, select: [known.key] });
    if (!there) return unreadable("D365 could not be read for this");
    const rows = compareRecords(recs.map((r) => ({ [known.key]: r.new_key as string })), there, [known.key], []);
    return { ...base, state: "read", note: null, summary: summarise(rows), rows: rows.filter((r) => r.state !== "new").slice(0, SHOWN), more: Math.max(0, rows.filter((r) => r.state !== "new").length - SHOWN) };
  }

  const row = await store.step(p.id, def.id, s.id);
  if (!row?.file_name || !row.mapping.length) return { ...base, state: "nofile", note: null };
  if (!row.extra.set) return unreadable("Read every field of this step first, so we know where D365 keeps these records");
  const e = s as EntityStep;
  const fields = fieldsOf(e, row.model);
  const out = mapAndCheck(fields, row.mapping, await store.rows(p.id, def.id, s.id)).out;
  const keys = fields.filter((f) => f.key).map((f) => f.name);
  if (!keys.length) return unreadable("This step has no key to compare by");
  const compare = fields.filter((f) => !f.key && row.mapping.some((m) => m.field === f.name && m.source)).map((f) => f.name);
  const there = await adapter.records(client, { set: row.extra.set, company: row.extra.shared ? null : company, select: [...keys, ...compare] });
  if (!there) return unreadable("D365 could not be read for this");
  const rows = compareRecords(out as Record<string, Scalar>[], there, keys, compare);
  const shown = rows.filter((r) => r.state !== "new");
  return { ...base, state: "read", note: null, summary: summarise(rows), rows: shown.slice(0, SHOWN), more: Math.max(0, shown.length - SHOWN) };
}

export async function getExists(deps: ApiDeps, id: string, moduleText: string | undefined, request: Request): Promise<ExistsView> {
  const { p, def, store } = await moduleOf(deps, id, moduleText);
  const b = await readJson(request).catch(() => ({} as Record<string, unknown>));
  const companies = await companiesOf(deps, p);
  const company = pickCompany(companies, b.company);
  const system = await targetSystem(deps, p);
  let client: Awaited<ReturnType<ApiDeps["runner"]["client"]>> | null = null;
  if (system?.secrets) {
    try { client = await deps.runner.client(system); } catch { client = null; }
  }
  const steps: ExistsStep[] = [];
  for (const s of def.steps) {
    try {
      const r = await existsOfStep(deps, p, def, store, s, company, client);
      if (r) steps.push(r);
    } catch (e) {
      steps.push({ id: s.id, label: s.label, kind: s.kind === "object" ? "object" : "entity", state: "unreadable", note: cut((e as Error).message || "D365 could not be read for this"), summary: null, rows: [], more: 0 });
    }
  }
  return { company, companies, steps, read_at: now(deps) };
}

// ---- push -----------------------------------------------------------------------------------------------------------------------------

const canPackage = (deps: ApiDeps, p: ProjectRow) => (step: EntityStep): boolean => !!step.entity.target && !!deps.runner.targets[p.target_type].pushEntity;

/** Looks at the pushes that are running and settles those D365 has finished. */
async function settle(deps: ApiDeps, p: ProjectRow, def: ModuleDef, store: ModuleStore, company: string | null): Promise<void> {
  const adapter = deps.runner.targets[p.target_type];
  const rows = await store.steps(p.id, def.id);
  const running = rows.filter((r) => pushOfRow(r, company)?.state === "running" && pushOfRow(r, company)?.ticket);
  if (!running.length) return;
  const system = await targetSystem(deps, p);
  if (!system) return;
  const client = await deps.runner.client(system);
  for (const r of running) {
    const cur = pushOfRow(r, company) as PushState;
    const res = await adapter.poll(client, cur.ticket as string);
    if (res.status === "running") continue;
    const next: PushState = { ...cur, state: res.status === "done" ? "done" : "failed", message: res.status === "done" ? (res.errors.length ? `${res.errors.length} records were refused` : null) : res.message ?? "D365 refused the import" };
    if (res.status === "done" && res.errors.length) next.state = "failed";
    await savePush(store, p.id, def.id, r.step, r.extra, company, next);
  }
}

async function savePush(store: ModuleStore, projectId: string, module: string, step: string, extra: Parameters<ModuleStore["saveStep"]>[3]["extra"], company: string | null, state: PushState): Promise<void> {
  const old = extra ?? {};
  await store.saveStep(projectId, module, step, { extra: { ...old, push: company ? old.push : state, pushes: company ? { ...(old.pushes ?? {}), [company]: state } : old.pushes } });
}

async function pushView(deps: ApiDeps, p: ProjectRow, def: ModuleDef, store: ModuleStore, wanted: unknown): Promise<PushView> {
  const companies = await companiesOf(deps, p);
  const company = pickCompany(companies, wanted);
  await settle(deps, p, def, store, company).catch(() => undefined);
  const ctx = await contextOf(deps, p, def, store);
  // A copy leaves a shared item where it is and does not copy what a person chose to skip.
  const left = new Set(def.steps.filter((s) => p.kind === "copy" && (moveOf(s, ctx) === "shared" || ctx.rows.get(s.id)?.extra.move === "skip")).map((s) => s.id));
  const items = pushItems(def, ctx, canPackage(deps, p), company).filter((i) => !left.has(i.step));
  const build = await buildView(deps, p);
  const level = build.levels.find((l) => l.modules.some((m) => m.id === def.id));
  const running = items.some((i) => i.state === "running") || (await deps.store.runs(p.id)).some((r) => r.status === "running");
  const lock = pushLock({ connected: build.connected, questions: openQuestions(def, ctx).length, prereq: build.block ?? (build.read_at ? null : "Check the prerequisites first"), level: level?.lock ?? null, busy: running });
  return { company, companies, items, next: nextPush(items), lock, running };
}

export async function getPush(deps: ApiDeps, id: string, moduleText: string | undefined, url: URL): Promise<PushView> {
  const { p, def, store } = await moduleOf(deps, id, moduleText);
  return pushView(deps, p, def, store, url.searchParams.get("company"));
}

/** "Push next": the first item that is not done, and nothing else. */
export async function pushNext(deps: ApiDeps, id: string, moduleText: string | undefined, request: Request): Promise<PushResult> {
  const { p, def, store } = await moduleOf(deps, id, moduleText);
  await assertChangeable(deps.store, p);
  const b = await readJson(request).catch(() => ({} as Record<string, unknown>));
  const before = await pushView(deps, p, def, store, b.company);
  if (before.lock) throw new ApiError(422, before.lock);
  const item = before.next;
  if (!item) throw new ApiError(422, "Everything is pushed");
  if (item.state === "waits") throw new ApiError(422, item.why ?? "This item is not ready");
  const done = (url: string | null = null): PushResult => ({ view: before, did: { how: item.how, step: item.step, label: item.label, url } });
  const step = stepOf(def, item.step);
  const company = before.company;

  if (item.how === "signoff") return done();
  if (item.how === "run") {
    await load(deps, p.id, def.id);
    await deps.audit({ id: p.id, label: p.name, action: "update", note: `${def.label}: pushed ${item.label} (test run)` });
    return { view: await pushView(deps, p, def, store, company), did: { how: "run", step: item.step, label: item.label, url: null } };
  }
  if (step.kind !== "entity") throw new ApiError(422, "This item cannot be pushed here");
  if (item.how === "download") return done(`/${item.step}/data`);

  // A package: the rows of the step, only those D365 does not already have, as one Data management import.
  const adapter = deps.runner.targets[p.target_type];
  const system = await targetSystem(deps, p);
  if (!system || !adapter.pushEntity || !step.entity.target || !company) throw new ApiError(422, "Connect the new system first");
  const row = await store.step(p.id, def.id, step.id);
  if (!row?.file_name) throw new ApiError(422, "Add a file first");
  const fields = fieldsOf(step, row.model);
  const out = mapAndCheck(fields, row.mapping, await store.rows(p.id, def.id, step.id));
  if (out.problems) throw new ApiError(422, "Fix the rows with problems first (Corrections)");
  const client = await deps.runner.client(system);
  const keys = fields.filter((f) => f.key).map((f) => f.name);
  const columns = fields.filter((f) => row.mapping.some((m) => m.field === f.name && (m.rule === "fixed" || m.source))).map((f) => f.name);
  let send = out.out;
  if (row.extra.set && adapter.records && keys.length) {
    const there = await adapter.records(client, { set: row.extra.set, company: row.extra.shared ? null : company, select: keys });
    if (there) send = toSend(out.out, compareRecords(out.out as Record<string, Scalar>[], there, keys, []), false);
  }
  const { ticket } = await adapter.pushEntity(client, { step: step.id, entity: step.entity.name, target: step.entity.target, company, tag: `DM-${def.id}-${step.id}`, key: keys, columns, rows: send.map((r) => columns.map((c) => (r[c] ?? null) as Scalar)) });
  await savePush(store, p.id, def.id, step.id, row.extra, company, { ticket, company, at: now(deps), state: "running", message: null });
  await deps.audit({ id: p.id, label: p.name, action: "update", note: `${def.label}: pushed ${item.label} to ${company}` });
  return { view: await pushView(deps, p, def, store, company), did: { how: "package", step: item.step, label: item.label, url: null } };
}

/** An item that was imported by hand in Data management: the user says so and the push goes on. */
export async function markPushed(deps: ApiDeps, id: string, moduleText: string | undefined, request: Request): Promise<PushView> {
  const { p, def, store } = await moduleOf(deps, id, moduleText);
  await assertChangeable(deps.store, p);
  const b = await readJson(request);
  const step = stepOf(def, str(b.step, "Step", { max: 40, required: true }));
  if (step.kind !== "entity") throw new ApiError(422, "Only a file step is imported by hand");
  const companies = await companiesOf(deps, p);
  const company = pickCompany(companies, b.company);
  const row = await store.step(p.id, def.id, step.id);
  if (b.done === false) {
    const pushes = { ...(row?.extra.pushes ?? {}) };
    if (company) delete pushes[company];
    await store.saveStep(p.id, def.id, step.id, { extra: { ...(row?.extra ?? {}), push: company && row?.extra.push?.company !== company ? row?.extra.push : null, pushes } });
  } else {
    await savePush(store, p.id, def.id, step.id, row?.extra, company, { ticket: null, company: company ?? "", at: now(deps), state: "done", message: "Imported by hand" });
  }
  await deps.audit({ id: p.id, label: p.name, action: "update", note: `${def.label}: ${step.label} ${b.done === false ? "marked as not imported" : "imported by hand"}` });
  return pushView(deps, p, def, store, company);
}

/** A company copy: what to do with one item. A shared item stays where it is, so it has no choice. */
export async function setMove(deps: ApiDeps, id: string, moduleText: string | undefined, stepText: string | undefined, request: Request): Promise<{ move: "shared" | "as_is" | "change" | "skip" }> {
  const { p, def, store } = await moduleOf(deps, id, moduleText);
  const step = stepOf(def, stepText);
  if (p.kind !== "copy") throw new ApiError(422, "Only a company copy sorts what moves");
  await assertChangeable(deps.store, p);
  const b = await readJson(request);
  const move = oneOf(b.move, "What to do", ["as_is", "change", "skip"] as const);
  const ctx = await contextOf(deps, p, def, store);
  if (moveOf(step, ctx) === "shared") throw new ApiError(422, "This item is shared by every company, so the copy leaves it where it is");
  const row = await store.step(p.id, def.id, step.id);
  await store.saveStep(p.id, def.id, step.id, { extra: { ...(row?.extra ?? {}), move } });
  await deps.audit({ id: p.id, label: p.name, action: "update", note: `${def.label}: ${step.label} ${move === "skip" ? "will not be copied" : move === "change" ? "is copied and changed" : "is copied as it is"}` });
  return { move };
}
