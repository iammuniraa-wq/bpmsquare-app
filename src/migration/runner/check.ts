import type { CheckContext, DimOrder, JobRow, ListId, Metric, ObjectId, RecordRow, RunRow, ValueRow } from "../contract";
import { LIST_IDS, SEP } from "../contract";
import { OBJECTS, OBJECT_BY_ID, usesList } from "../model/objects";
import type { UsedValue } from "../engine/check";
import { checkRows, collectRefs } from "../engine/check";
import { controlFromRows } from "./controlFromRows";
import { planLoads } from "./plan";
import type { RState, StepResult, Tick } from "./util";
import { CHECK_PAGE, KEY_PAGE, StepError, clientFor, ensureFields, metricsOf, newCompanies, refused, retryable, saveCounts, targetRole } from "./util";

// The engine decides; these steps feed it page by page and write down what it said.

/**
 * The codes the new system already has, one list per step. A list or a company that cannot be read counts as empty, which the check takes as
 * "unknown, keep the code". A refused sign-in is not that: it stops the job.
 */
export async function targetValuesStep(t: Tick, job: JobRow, run: RunRow | null): Promise<StepResult> {
  const role = targetRole(run);
  const system = (await t.store.systems(t.project.id)).find((s) => s.role === role);
  if (!system || system.status !== "ok") {
    if (run) throw new StepError(run.kind === "final" ? "The new live system is not connected" : "The new test system is not connected", "not_connected");
    return { done: true };
  }
  const at = Number(job.state.cursor ?? 0) || 0;
  const list = LIST_IDS[at];
  if (!list) return { done: true };
  const adapter = t.deps.targets[t.project.target_type];
  const client = await clientFor(t, role);
  const { codes } = newCompanies(await t.store.companies(t.project.id));
  const found = new Map<string, string>();
  for (const company of codes.length ? codes : [null]) {
    try {
      for (const v of await adapter.listValues(client, list, company)) if (!found.has(v.value)) found.set(v.value, v.label);
    } catch (e) {
      if (refused(e) || retryable(e)) throw e;
    }
  }
  await t.store.replaceTargetValues(t.project.id, list, [...found].map(([value, label]) => ({ value, label })));
  t.existing = null;
  return at + 1 < LIST_IDS.length ? { done: false, state: { cursor: String(at + 1) } } : { done: true };
}

async function existingCodes(t: Tick): Promise<Map<ListId, ReadonlySet<string>>> {
  if (!t.existing) {
    const by = new Map<string, Set<string>>();
    for (const v of await t.store.targetValues(t.project.id)) {
      const set = by.get(v.list) ?? new Set<string>();
      set.add(v.value);
      by.set(v.list, set);
    }
    t.existing = by;
  }
  return t.existing as Map<ListId, ReadonlySet<string>>;
}

/** Only what the user chose goes into the check; a match the check found itself is found again, so it follows the new system when its codes change. */
function chosenValues(values: readonly ValueRow[]): Map<ListId, Map<string, string>> {
  const out = new Map<ListId, Map<string, string>>();
  for (const v of values) {
    if (v.origin !== "user" || v.new_value === null) continue;
    const m = out.get(v.list) ?? new Map<string, string>();
    m.set(v.old_value, v.new_value);
    out.set(v.list, m);
  }
  return out;
}

/**
 * A set-up code that is in the new system because one of our own runs put it there must not count as "already there": the record would be skipped
 * and a corrected name would never arrive. So the codes of records loaded by a run into the same system (test runs: the test system; the final
 * load: the live one) are taken out of the list before the check.
 */
async function withoutOurs(t: Tick, job: JobRow, run: RunRow | null, object: ObjectId, existing: Map<ListId, ReadonlySet<string>>): Promise<Map<ListId, ReadonlySet<string>>> {
  const list = OBJECT_BY_ID[object].provides;
  const have = list ? existing.get(list) : undefined;
  if (!list || !have || have.size === 0) return existing;
  if (!t.ours || t.ours.job !== job.id) {
    const kind = run?.kind === "final" ? "final" : "test";
    const runs = new Set((await t.store.runs(t.project.id)).filter((r) => r.kind === kind).map((r) => r.id));
    const codes = new Set<string>();
    const field = OBJECT_BY_ID[object].key[0];
    let after: string | null = null;
    for (;;) {
      const page: RecordRow[] = await t.store.records(t.project.id, { object, after, limit: KEY_PAGE });
      for (const r of page) {
        const by = kind === "final" ? r.live_run : r.loaded_run;
        if (!by || !runs.has(by) || !r.data) continue;
        const code = object === "dimension_values" ? `${String(r.data.dimension ?? "")}=${String(r.data.value ?? "")}` : String(r.data[field] ?? "");
        if (code) codes.add(code.toUpperCase());
      }
      if (page.length < KEY_PAGE) break;
      after = page[page.length - 1].id;
    }
    t.ours = { job: job.id, codes };
  }
  const ours = t.ours.codes;
  if (!ours.size) return existing;
  const out = new Map(existing);
  out.set(list, new Set([...have].filter((code) => !ours.has(code.toUpperCase()))));
  return out;
}

/** For each switched-on set-up object this one draws on: the codes of its records, as the old system spells them, in capitals. */
async function readCodes(t: Tick, job: JobRow, object: ObjectId, included: ReadonlySet<ObjectId>): Promise<Map<ListId, ReadonlySet<string>>> {
  if (t.read?.job === job.id) return t.read.lists;
  const lists = new Map<ListId, ReadonlySet<string>>();
  for (const o of OBJECTS) {
    if (!o.provides || o.id === object || !included.has(o.id) || !usesList(OBJECT_BY_ID[object], o.provides)) continue;
    const codes = new Set<string>();
    let after: string | null = null;
    for (;;) {
      const page: RecordRow[] = await t.store.records(t.project.id, { object: o.id, after, limit: KEY_PAGE });
      // A dimension value's key is "dimension|value"; where it is used it is written "dimension=value".
      for (const r of page) codes.add((o.id === "dimension_values" ? r.old_key.replace("|", "=") : r.old_key).toUpperCase());
      if (page.length < KEY_PAGE) break;
      after = page[page.length - 1].id;
    }
    lists.set(o.provides, codes);
  }
  t.read = { job: job.id, lists };
  return lists;
}

const slotOf = (r: Pick<RecordRow, "new_company" | "new_key">): string | null => (r.new_company !== null && r.new_key !== null ? r.new_company.toUpperCase() + SEP + r.new_key.toUpperCase() : null);

/**
 * The numbers taken by the records this check job has already passed. Within one tick the map is carried along; after a pause or a crash it is
 * built again from the records up to the cursor, which hold exactly what the check wrote. Balance records never clash, so they need none.
 */
async function takenUpTo(t: Tick, job: JobRow, object: ObjectId, cursor: string | null): Promise<Map<string, string>> {
  if (cursor === null || OBJECT_BY_ID[object].group === "balances") return new Map();
  if (t.taken && t.taken.job === job.id && t.taken.cursor === cursor) return t.taken.map;
  const map = new Map<string, string>();
  let after: string | null = null;
  for (;;) {
    const page: RecordRow[] = await t.store.records(t.project.id, { object, after, limit: KEY_PAGE });
    for (const r of page) {
      if (r.id > cursor) return map;
      const slot = slotOf(r);
      if (slot !== null && !map.has(slot)) map.set(slot, r.old_company + SEP + r.old_key);
    }
    if (page.length < KEY_PAGE) return map;
    after = page[page.length - 1].id;
  }
}

/**
 * Every value the page used goes to the Values tab. A choice of the user is never replaced. `used` is counted from zero by a check of all objects;
 * a check of a few objects only adds values that are new, so it cannot count the same records twice.
 */
async function noteValues(t: Tick, used: readonly UsedValue[], full: boolean): Promise<void> {
  if (!used.length) return;
  const current = new Map((await t.store.values(t.project.id)).map((v) => [v.list + SEP + v.old_value, v]));
  const rows: Pick<ValueRow, "list" | "old_value" | "new_value" | "origin" | "used">[] = [];
  for (const u of used) {
    const cur = current.get(u.list + SEP + u.old_value);
    if (!cur) {
      rows.push({ list: u.list, old_value: u.old_value, new_value: u.new_value, origin: "auto", used: u.count });
      continue;
    }
    const count = full ? cur.used + u.count : cur.used;
    const kept = cur.origin === "user" && cur.new_value !== null;
    const new_value = kept ? cur.new_value : u.new_value;
    if (count !== cur.used || new_value !== cur.new_value) rows.push({ list: u.list, old_value: u.old_value, new_value, origin: kept ? "user" : "auto", used: count });
  }
  if (rows.length) await t.store.saveValues(t.project.id, rows);
}

async function resetUsed(t: Tick): Promise<void> {
  const rows = (await t.store.values(t.project.id)).filter((v) => v.used !== 0);
  if (rows.length) await t.store.saveValues(t.project.id, rows.map((v) => ({ list: v.list, old_value: v.old_value, new_value: v.new_value, origin: v.origin, used: 0 })));
}

/** The totals of this object that no old system adds up for us; they are added up from the rows, again after every check because the amount rules may have changed. */
async function metricsFromRows(t: Tick, object: ObjectId, company: string): Promise<Metric[]> {
  const metrics = metricsOf(object);
  if (!metrics.length || t.project.access === "files") return metrics;
  const online = t.deps.onlinePacks[t.project.source_type];
  if (t.project.access === "online") return online ? metrics.filter((m) => !online.ownTotals.includes(m)) : [];
  const pack = t.deps.bridgePacks[t.project.source_type];
  if (!pack) return [];
  const bridge = await t.store.bridge(t.project.id);
  return metrics.filter((m) => pack.totalSql(m, { company, schema: bridge?.schema ?? {}, cutover: t.project.cutover }) === null);
}

/**
 * The new system's default dimension order, for files that carry dimensions by position (a D365 export). Asked once per tick and only when
 * a rule takes dimensions; a system that is not connected or cannot say gives null, and the check then says what is missing.
 */
async function dimOrder(t: Tick, run: RunRow | null, fields: readonly { field: string; source?: string | null }[]): Promise<DimOrder | null> {
  if (t.dimOrder !== undefined) return t.dimOrder;
  if (!fields.some((f) => f.field === "dimensions" && f.source)) return null;
  const adapter = t.deps.targets[t.project.target_type];
  const role = targetRole(run);
  const system = (await t.store.systems(t.project.id)).find((s) => s.role === role);
  t.dimOrder = null;
  if (!adapter.dimensionOrder || !system || system.status !== "ok") return null;
  try {
    t.dimOrder = await adapter.dimensionOrder(await clientFor(t, role));
  } catch (e) {
    if (refused(e)) throw e;
    console.error("migration check: dimension order not read", e instanceof Error ? e.message : e);
  }
  return t.dimOrder;
}

/** One page of one object. Writing the same page twice writes the same thing, so the cursor is saved last. */
export async function checkStep(t: Tick, job: JobRow, run: RunRow | null): Promise<StepResult> {
  const object = job.object;
  if (!object) throw new StepError("A check has no object", "plan");
  const state: RState = job.state;
  const cursor = state.cursor ?? null;
  const pid = t.project.id;
  const objects = await t.store.objects(pid);
  const included = new Set(objects.filter((o) => o.included).map((o) => o.object));

  if (cursor === null && state.reset) await resetUsed(t);
  const page = included.has(object) ? await t.store.records(pid, { object, after: cursor, limit: CHECK_PAGE }) : [];
  if (page.length) {
    const fields = await ensureFields(t, object);
    const ctx: CheckContext = {
      object, target: t.project.target_type,
      companies: await t.store.companies(pid),
      fields,
      values: chosenValues(await t.store.values(pid)),
      existing: await withoutOurs(t, job, run, object, await existingCodes(t)),
      included,
      keep: objects.find((o) => o.object === object)?.keep ?? null,
      read: await readCodes(t, job, object, included),
      refs: new Map(),
      taken: await takenUpTo(t, job, object, cursor),
      dimOrder: await dimOrder(t, run, fields),
    };
    const rows = page.map((r) => ({ old_company: r.old_company, old_key: r.old_key, raw: r.raw }));
    ctx.refs = await t.store.lookupRefs(pid, collectRefs(rows, ctx));
    const result = checkRows(rows, ctx);
    const found = new Map(page.map((r) => [r.old_company + SEP + r.old_key, r]));
    await t.store.updateRecords(pid, result.records.flatMap((r) => {
      const row = found.get(r.old_company + SEP + r.old_key);
      if (!row) return [];
      // A record already in the live system stays loaded whatever the check says now; it is not sent there again.
      const live = !!row.live_run;
      return [{ id: row.id, new_company: r.new_company, new_key: r.new_key, title: r.title, data: r.data, state: live ? "loaded" as const : r.state, problems: live ? [] : r.problems }];
    }));
    await noteValues(t, result.used, !!state.full);
    const last = page[page.length - 1].id;
    t.taken = { job: job.id, cursor: last, map: ctx.taken };
    return { done: false, state: { cursor: last, rows: (state.rows ?? 0) + page.length, full: state.full } };
  }

  if (included.has(object)) {
    await saveCounts(t.store, pid, object);
    for (const c of await t.store.companies(pid)) {
      if (c.mode === "skip") continue;
      const metrics = await metricsFromRows(t, object, c.old_code);
      if (metrics.length) await controlFromRows(t.store, pid, object, { companies: [c.old_code], metrics });
    }
  }
  if (run) await planLoads(t.store, t.project, run, job, t.deps.targets[t.project.target_type], t.deps.now);
  return { done: true };
}
