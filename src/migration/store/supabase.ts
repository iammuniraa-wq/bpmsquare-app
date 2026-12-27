import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  BridgeRow, CompanyRow, JobKind, JobRow, JobState, JobStatus, Metric, ObjectId, ObjectRow, Problem, ProjectRow, RecordRow, RecordState, RefKey, RunRow, SourceRow,
  Store, SystemRow, TargetValueRow, TotalRow, ValueRow, Canonical,
} from "../contract";
import { SEP } from "../contract";
import { fetchAllRows } from "../host/rows";
import {
  IN_CHUNK, KEY_CHUNK, PAGE, RECORD_CHUNK, WRITE_CHUNK, chunk, cleanSearch, emptyCounts, lastByKey, mayClaim, nextRef, notYourProject, refValue, runTag, runningError,
  RECORD_STATES,
} from "./shared";

// The Store on Supabase. The tables have RLS on and no policy, so this runs on the service-role client: EVERY query below names tenant_id
// (and the project where the table has one). Nothing here trusts a project id before it was looked up with the tenant.

export type StoreOptions = {
  seal(text: string): string;
  unseal(text: string): string;
  now?: () => Date;
};
export type SupabaseStore = Store;

type DbError = { code?: string; message: string };
type Res<T> = { data: T | null; error: DbError | null };

/** The tables are not there yet: the SQL has not run (Postgres 42P01, or PostgREST's schema cache PGRST205). */
export function isMissingTable(e: unknown): boolean {
  if (!e || typeof e !== "object") return false;
  const x = e as { code?: unknown; message?: unknown };
  if (x.code === "42P01" || x.code === "PGRST205") return true;
  return typeof x.message === "string" && /could not find the table|relation "?[\w.]*dm_\w+"? does not exist/i.test(x.message);
}

const T = {
  projects: "dm_projects", systems: "dm_systems", bridges: "dm_bridges", companies: "dm_companies", objects: "dm_objects", values: "dm_values", targetValues: "dm_target_values",
  records: "dm_records", runs: "dm_runs", totals: "dm_totals", jobs: "dm_jobs",
} as const;

const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const text = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

export function supabaseStore(db: SupabaseClient, tenantId: string, opts: StoreOptions): SupabaseStore {
  const now = opts.now ?? (() => new Date());
  const iso = (): string => now().toISOString();

  const fail = (e: DbError): never => {
    throw Object.assign(new Error(e.message), { code: e.code });
  };
  const run = async <R>(p: PromiseLike<Res<R>>): Promise<R> => {
    const { data, error } = await p;
    if (error) fail(error);
    return data as R;
  };
  const pool = async <X>(items: X[], size: number, fn: (x: X) => Promise<void>): Promise<void> => {
    let i = 0;
    await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => { while (i < items.length) await fn(items[i++]); }));
  };

  // A project id that came from a caller is looked up WITH the tenant before anything is written under it. Only a yes is remembered.
  const verified = new Set<string>();
  const owned = async (projectId: string): Promise<void> => {
    if (verified.has(projectId)) return;
    const row = await run<{ id: string } | null>(db.from(T.projects).select("id").eq("tenant_id", tenantId).eq("id", projectId).maybeSingle());
    if (!row) throw notYourProject();
    verified.add(projectId);
  };
  const verifiedRuns = new Set<string>();
  const ownedRun = async (projectId: string, runId: string): Promise<void> => {
    if (verifiedRuns.has(runId)) return;
    const row = await run<{ id: string } | null>(db.from(T.runs).select("id").eq("tenant_id", tenantId).eq("project_id", projectId).eq("id", runId).maybeSingle());
    if (!row) throw notYourProject();
    verifiedRuns.add(runId);
  };
  const scope = (table: string, projectId: string, cols = "*") => db.from(table).select(cols).eq("tenant_id", tenantId).eq("project_id", projectId);
  const own = (extra: Record<string, unknown>, projectId: string) => ({ ...extra, tenant_id: tenantId, project_id: projectId });

  const toProject = (r: Record<string, unknown>): ProjectRow => ({
    id: r.id as string, tenant_id: r.tenant_id as string, ref: r.ref as string, name: r.name as string, kind: r.kind as ProjectRow["kind"],
    source_type: r.source_type as ProjectRow["source_type"], target_type: r.target_type as ProjectRow["target_type"], access: r.access as ProjectRow["access"],
    stage: r.stage as ProjectRow["stage"], cutover: text(r.cutover), options: (r.options ?? {}) as ProjectRow["options"],
    signed_off_by: text(r.signed_off_by), signed_off_at: text(r.signed_off_at), signed_off_run: text(r.signed_off_run), created_by: text(r.created_by),
    created_at: r.created_at as string, updated_at: r.updated_at as string,
  });
  const toSystem = (r: Record<string, unknown>): SystemRow => ({
    id: r.id as string, tenant_id: r.tenant_id as string, project_id: r.project_id as string, role: r.role as SystemRow["role"], product: r.product as SystemRow["product"],
    config: (r.config ?? {}) as SystemRow["config"], secrets: text(r.secrets), status: r.status as SystemRow["status"], message: text(r.message), checked_at: text(r.checked_at),
    info: (r.info ?? {}) as SystemRow["info"],
  });
  const toBridge = (r: Record<string, unknown>): BridgeRow => ({
    id: r.id as string, tenant_id: r.tenant_id as string, project_id: r.project_id as string, token_hash: r.token_hash as string, last_seen_at: text(r.last_seen_at),
    version: text(r.version), machine: text(r.machine), schema: (r.schema ?? null) as BridgeRow["schema"], revoked_at: text(r.revoked_at), created_at: r.created_at as string,
  });
  const toCompany = (r: Record<string, unknown>): CompanyRow => ({
    id: r.id as string, tenant_id: r.tenant_id as string, project_id: r.project_id as string, old_code: r.old_code as string, old_name: (r.old_name ?? "") as string,
    old_currency: text(r.old_currency), mode: r.mode as CompanyRow["mode"], new_code: (r.new_code ?? "") as string, new_name: (r.new_name ?? "") as string,
    new_currency: text(r.new_currency), key_prefix: (r.key_prefix ?? "") as string, restart_numbers: r.restart_numbers === true,
  });
  const toObject = (r: Record<string, unknown>): ObjectRow => ({
    id: r.id as string, tenant_id: r.tenant_id as string, project_id: r.project_id as string, object: r.object as ObjectId, included: r.included === true,
    fields: (r.fields ?? []) as ObjectRow["fields"], columns: (r.columns ?? []) as string[], total: Number(r.total ?? 0), ready: Number(r.ready ?? 0),
    waiting: Number(r.waiting ?? 0), loaded: Number(r.loaded ?? 0), failed: Number(r.failed ?? 0), read_at: text(r.read_at),
    // Absent until 0282 has run: read as nothing.
    model: (r.model ?? null) as ObjectRow["model"], proposal: (r.proposal ?? null) as ObjectRow["proposal"], keep: (r.keep ?? null) as ObjectRow["keep"],
  });
  const toValue = (r: Record<string, unknown>): ValueRow => ({
    id: r.id as string, tenant_id: r.tenant_id as string, project_id: r.project_id as string, list: r.list as ValueRow["list"], old_value: r.old_value as string,
    new_value: text(r.new_value), origin: r.origin as ValueRow["origin"], used: Number(r.used ?? 0),
  });
  const toTargetValue = (r: Record<string, unknown>): TargetValueRow => ({
    tenant_id: r.tenant_id as string, project_id: r.project_id as string, list: r.list as TargetValueRow["list"], value: r.value as string, label: (r.label ?? "") as string,
  });
  const readJson = <X>(v: unknown): X => JSON.parse(opts.unseal(String(v))) as X;
  const toRecord = (r: Record<string, unknown>): RecordRow => ({
    id: r.id as string, tenant_id: r.tenant_id as string, project_id: r.project_id as string, object: r.object as ObjectId, old_company: r.old_company as string,
    old_key: r.old_key as string, new_company: text(r.new_company), new_key: text(r.new_key), title: (r.title ?? "") as string, raw: readJson<SourceRow>(r.raw),
    data: r.data === null || r.data === undefined ? null : readJson<Canonical>(r.data), state: r.state as RecordState, problems: (r.problems ?? []) as Problem[],
    loaded_run: text(r.loaded_run),
    live_run: text(r.live_run),
  });
  const toRun = (r: Record<string, unknown>): RunRow => ({
    id: r.id as string, tenant_id: r.tenant_id as string, project_id: r.project_id as string, no: Number(r.no), kind: r.kind as RunRow["kind"], status: r.status as RunRow["status"],
    tag: r.tag as string, started_at: r.started_at as string, finished_at: text(r.finished_at), loaded: Number(r.loaded ?? 0), failed: Number(r.failed ?? 0),
    message: text(r.message), started_by: text(r.started_by),
  });
  const toTotal = (r: Record<string, unknown>): TotalRow => ({
    tenant_id: r.tenant_id as string, project_id: r.project_id as string, run_id: text(r.run_id), metric: r.metric as Metric, company: r.company as string,
    old_amount: num(r.old_amount), new_amount: num(r.new_amount),
  });
  const toJob = (r: Record<string, unknown>): JobRow => ({
    id: r.id as string, tenant_id: r.tenant_id as string, project_id: r.project_id as string, run_id: text(r.run_id), seq: Number(r.seq), kind: r.kind as JobKind,
    worker: r.worker as JobRow["worker"], object: (text(r.object) as ObjectId | null), company: text(r.company), metric: (text(r.metric) as Metric | null),
    status: r.status as JobStatus, attempts: Number(r.attempts ?? 0), not_before: r.not_before as string, state: (r.state ?? {}) as JobState, message: text(r.message),
  });
  const rows = (x: unknown): Record<string, unknown>[] => (x ?? []) as Record<string, unknown>[];

  // PostgREST gives 1,000 rows at most, so every list goes through fetchAllRows with an order that never ties.
  const all = <X>(table: string, projectId: string, order: string[], map: (r: Record<string, unknown>) => X, filter?: (q: ReturnType<typeof scope>) => ReturnType<typeof scope>): Promise<X[]> =>
    fetchAllRows<Record<string, unknown>>((from, to) => {
      let q = scope(table, projectId);
      if (filter) q = filter(q);
      for (const o of order) q = q.order(o);
      return q.range(from, to) as never;
    }).then((r) => r.map(map));

  const nextProjectRef = async (): Promise<string> => {
    const refs = await fetchAllRows<{ ref: string }>((from, to) => db.from(T.projects).select("ref").eq("tenant_id", tenantId).order("ref").range(from, to) as never);
    return nextRef(refs.map((r) => r.ref));
  };

  const store: SupabaseStore = {
    tenantId,

    async projects() {
      const r = await fetchAllRows<Record<string, unknown>>((from, to) => db.from(T.projects).select("*").eq("tenant_id", tenantId).order("created_at", { ascending: false }).order("ref", { ascending: false }).range(from, to) as never);
      return r.map(toProject);
    },
    async project(id) {
      const r = await run<Record<string, unknown> | null>(db.from(T.projects).select("*").eq("tenant_id", tenantId).eq("id", id).maybeSingle());
      if (r) verified.add(id);
      return r ? toProject(r) : null;
    },
    async createProject(p) {
      for (let attempt = 0; ; attempt += 1) {
        const ref = await nextProjectRef();
        const { data, error } = await db.from(T.projects).insert({
          tenant_id: tenantId, ref, name: p.name, kind: p.kind, source_type: p.source_type, target_type: p.target_type, access: p.access, options: p.options ?? {},
          created_by: p.created_by ?? null, cutover: p.cutover ?? null, created_at: iso(), updated_at: iso(),
        }).select("*").single();
        if (!error) {
          verified.add((data as { id: string }).id);
          return toProject(data as Record<string, unknown>);
        }
        // Two people created a project at the same moment: the other one took this number. Take the next.
        if (error.code === "23505" && attempt < 8) continue;
        fail(error);
      }
    },
    async updateProject(id, patch) {
      const { id: _i, tenant_id: _t, ref: _r, ...rest } = patch as Record<string, unknown>;
      await run(db.from(T.projects).update({ ...rest, updated_at: iso() }).eq("tenant_id", tenantId).eq("id", id));
    },
    async deleteProject(id) {
      await run(db.from(T.projects).delete().eq("tenant_id", tenantId).eq("id", id));
      verified.delete(id);
    },

    async systems(projectId) {
      return all(T.systems, projectId, ["role"], toSystem);
    },
    async saveSystem(projectId, role, patch) {
      await owned(projectId);
      const update = () => run(db.from(T.systems).update({ ...patch, updated_at: iso() }).eq("tenant_id", tenantId).eq("project_id", projectId).eq("role", role).select("id"));
      if (rows(await update()).length) return;
      const p = await store.project(projectId);
      if (!p) throw notYourProject();
      const { error } = await db.from(T.systems).insert({
        ...own({ role, product: patch.product ?? (role === "source" ? p.source_type : p.target_type) }, projectId), config: patch.config ?? {}, secrets: patch.secrets ?? null,
        status: patch.status ?? "new", message: patch.message ?? null, checked_at: patch.checked_at ?? null, info: patch.info ?? {}, updated_at: iso(),
      });
      if (!error) return;
      if (error.code !== "23505") fail(error);
      await update(); // somebody else created the row between our update and insert
    },

    async bridge(projectId) {
      const r = await run<unknown[]>(scope(T.bridges, projectId).is("revoked_at", null).order("created_at", { ascending: false }).limit(1));
      return rows(r)[0] ? toBridge(rows(r)[0]) : null;
    },
    async createBridge(projectId, tokenHash) {
      await owned(projectId);
      await run(db.from(T.bridges).update({ revoked_at: iso() }).eq("tenant_id", tenantId).eq("project_id", projectId).is("revoked_at", null));
      const r = await run<Record<string, unknown>>(db.from(T.bridges).insert(own({ token_hash: tokenHash, created_at: iso() }, projectId)).select("*").single());
      return toBridge(r);
    },
    async updateBridge(id, patch) {
      await run(db.from(T.bridges).update(patch).eq("tenant_id", tenantId).eq("id", id));
    },

    async companies(projectId) {
      return all(T.companies, projectId, ["old_code"], toCompany);
    },
    async saveCompanies(projectId, input) {
      await owned(projectId);
      for (const part of chunk(lastByKey(input, (c) => c.old_code), WRITE_CHUNK)) {
        await run(db.from(T.companies).upsert(part.map((c) => own({
          old_code: c.old_code, old_name: c.old_name, old_currency: c.old_currency, mode: c.mode, new_code: c.new_code, new_name: c.new_name, new_currency: c.new_currency,
          key_prefix: c.key_prefix, restart_numbers: c.restart_numbers,
        }, projectId)), { onConflict: "project_id,old_code" }));
      }
    },

    async objects(projectId) {
      return all(T.objects, projectId, ["object"], toObject);
    },
    async saveObject(projectId, object, patch) {
      await owned(projectId);
      await run(db.from(T.objects).upsert(own({ object, ...patch }, projectId), { onConflict: "project_id,object" }));
    },

    async values(projectId, list) {
      return all(T.values, projectId, ["list", "old_value"], toValue, list ? (q) => q.eq("list", list) : undefined);
    },
    async saveValues(projectId, input) {
      await owned(projectId);
      for (const part of chunk(lastByKey(input, (v) => v.list + SEP + v.old_value), WRITE_CHUNK)) {
        await run(db.from(T.values).upsert(part.map((v) => own({ list: v.list, old_value: v.old_value, new_value: v.new_value, origin: v.origin, used: v.used }, projectId)), { onConflict: "project_id,list,old_value" }));
      }
    },
    async targetValues(projectId, list) {
      return all(T.targetValues, projectId, ["list", "value"], toTargetValue, list ? (q) => q.eq("list", list) : undefined);
    },
    async replaceTargetValues(projectId, list, input) {
      await owned(projectId);
      await run(db.from(T.targetValues).delete().eq("tenant_id", tenantId).eq("project_id", projectId).eq("list", list));
      for (const part of chunk(lastByKey(input, (v) => v.value), WRITE_CHUNK)) {
        await run(db.from(T.targetValues).insert(part.map((v) => own({ list, value: v.value, label: v.label }, projectId))));
      }
    },

    async putRaw(projectId, object, input) {
      await owned(projectId);
      for (const part of chunk(lastByKey(input, (r) => r.old_company + SEP + r.old_key), RECORD_CHUNK)) {
        await run(db.from(T.records).upsert(part.map((r) => own({
          object, old_company: r.old_company, old_key: r.old_key, title: r.title, raw: opts.seal(JSON.stringify(r.raw)), data: null, new_company: null, new_key: null,
          state: "read", problems: [], updated_at: iso(),
        }, projectId)), { onConflict: "project_id,object,old_company,old_key" }));
      }
    },
    async clearRaw(projectId, object, oldCompany) {
      await run(db.from(T.records).delete().eq("tenant_id", tenantId).eq("project_id", projectId).eq("object", object).eq("old_company", oldCompany).is("live_run", null));
      await run(db.from(T.records).update({ state: "loaded" }).eq("tenant_id", tenantId).eq("project_id", projectId).eq("object", object).eq("old_company", oldCompany));
    },
    async readRows(projectId, object, oldCompany, keys) {
      const out = new Map<string, SourceRow>();
      for (const part of chunk([...new Set(keys)], KEY_CHUNK)) {
        const found = rows(await run<unknown[]>(scope(T.records, projectId).eq("object", object).eq("old_company", oldCompany).eq("state", "read").in("old_key", part)));
        for (const r of found) out.set(r.old_key as string, toRecord(r).raw);
      }
      return out;
    },
    async records(projectId, q) {
      const out: RecordRow[] = [];
      let after = q.after ?? null;
      const needle = cleanSearch(q.search);
      while (out.length < q.limit) {
        const n = Math.min(PAGE, q.limit - out.length);
        let b = scope(T.records, projectId).eq("object", q.object);
        if (q.states?.length) b = b.in("state", q.states);
        if (q.old_company) b = b.eq("old_company", q.old_company);
        if (q.new_company) b = b.eq("new_company", q.new_company);
        if (needle) b = b.or(`old_key.ilike.*${needle}*,title.ilike.*${needle}*`);
        if (after) b = b.gt("id", after);
        const page = rows(await run<unknown[]>(b.order("id").limit(n))).map(toRecord);
        out.push(...page);
        if (page.length < n) break;
        after = page[page.length - 1].id;
      }
      return out;
    },
    async recordsByIds(projectId, ids) {
      const found = new Map<string, RecordRow>();
      for (const part of chunk([...new Set(ids)], IN_CHUNK)) {
        for (const r of rows(await run<unknown[]>(scope(T.records, projectId).in("id", part)))) found.set(r.id as string, toRecord(r));
      }
      return ids.flatMap((id) => (found.has(id) ? [found.get(id) as RecordRow] : []));
    },
    async updateRecords(projectId, input) {
      const merged = new Map<string, Record<string, unknown>>();
      for (const { id, ...patch } of input) merged.set(id, { ...merged.get(id), ...patch });
      // Rows that get the same change (state "loaded", loaded_run, ...) go in one statement; the rest one by one, a few at a time.
      const groups = new Map<string, { patch: Record<string, unknown>; ids: string[] }>();
      for (const [id, patch] of merged) {
        if (!Object.keys(patch).length) continue;
        const key = JSON.stringify(patch);
        const g = groups.get(key);
        if (g) g.ids.push(id);
        else groups.set(key, { patch, ids: [id] });
      }
      const jobs = [...groups.values()].flatMap((g) => chunk(g.ids, IN_CHUNK).map((ids) => ({ patch: g.patch, ids })));
      await owned(projectId);
      await pool(jobs, 6, async (g) => {
        const body: Record<string, unknown> = { ...g.patch, updated_at: iso() };
        if ("data" in body) body.data = body.data === null || body.data === undefined ? null : opts.seal(JSON.stringify(body.data));
        await run(db.from(T.records).update(body).eq("tenant_id", tenantId).eq("project_id", projectId).in("id", g.ids));
      });
    },
    async countRecords(projectId, object) {
      const out = emptyCounts();
      await Promise.all(RECORD_STATES.map(async (state) => {
        const { count, error } = await db.from(T.records).select("id", { count: "exact", head: true }).eq("tenant_id", tenantId).eq("project_id", projectId).eq("object", object).eq("state", state);
        if (error) fail(error);
        out[state] = count ?? 0;
      }));
      return out;
    },
    async lookupRefs(projectId, refs: RefKey[]) {
      const out = new Map<string, string>();
      const groups = new Map<string, { object: ObjectId; company: string; keys: Set<string> }>();
      for (const r of refs) {
        const k = r.object + SEP + r.company;
        const g = groups.get(k) ?? { object: r.object, company: r.company, keys: new Set<string>() };
        g.keys.add(r.key);
        groups.set(k, g);
      }
      for (const g of groups.values()) {
        const plain = [...g.keys].filter((k) => !/["\\]/.test(k));
        const odd = [...g.keys].filter((k) => /["\\]/.test(k));
        const found: Record<string, unknown>[] = [];
        for (const part of chunk(plain, KEY_CHUNK)) {
          found.push(...rows(await run<unknown[]>(scope(T.records, projectId, "old_key,new_key,state").eq("object", g.object).eq("old_company", g.company).in("old_key", part))));
        }
        for (const k of odd) found.push(...rows(await run<unknown[]>(scope(T.records, projectId, "old_key,new_key,state").eq("object", g.object).eq("old_company", g.company).eq("old_key", k))));
        for (const r of found) {
          const v = refValue({ state: r.state as RecordState, old_key: r.old_key as string, new_key: text(r.new_key) });
          if (v !== null) out.set(g.object + SEP + g.company + SEP + (r.old_key as string), v);
        }
      }
      return out;
    },

    async runs(projectId) {
      return all(T.runs, projectId, ["no"], toRun);
    },
    async createRun(projectId, p) {
      await owned(projectId);
      const proj = await store.project(projectId);
      if (!proj) throw notYourProject();
      for (let attempt = 0; ; attempt += 1) {
        const existing = await all(T.runs, projectId, ["no"], toRun);
        if (existing.some((r) => r.status === "running")) throw runningError();
        const no = existing.reduce((m, r) => Math.max(m, r.no), 0) + 1;
        const { data, error } = await db.from(T.runs).insert(own({ no, kind: p.kind, tag: runTag(proj.ref, p.kind, no), started_by: p.started_by ?? null, started_at: iso() }, projectId)).select("*").single();
        if (!error) return toRun(data as Record<string, unknown>);
        if (error.code !== "23505") fail(error);
        // Either the run number or the "one running" index said no: ask again, the loop at the top tells which.
        if (attempt >= 8) fail(error);
      }
    },
    async updateRun(id, patch) {
      await run(db.from(T.runs).update(patch).eq("tenant_id", tenantId).eq("id", id));
    },
    async totals(projectId, runId) {
      return all(T.totals, projectId, ["metric", "company", "id"], toTotal, (q) => (runId === null ? q.is("run_id", null) : q.eq("run_id", runId)));
    },
    async saveTotals(projectId, runId, input) {
      await owned(projectId);
      if (runId !== null) await ownedRun(projectId, runId);
      const deduped = lastByKey(input, (r) => r.metric + SEP + r.company);
      // numeric(24,4) has no unique key with a null run, so a replace is a delete for the same metric and company, then an insert.
      const byMetric = new Map<string, string[]>();
      for (const r of deduped) byMetric.set(r.metric, [...(byMetric.get(r.metric) ?? []), r.company]);
      for (const [metric, companies] of byMetric) {
        for (const part of chunk(companies, IN_CHUNK)) {
          let d = db.from(T.totals).delete().eq("tenant_id", tenantId).eq("project_id", projectId).eq("metric", metric).in("company", part);
          d = runId === null ? d.is("run_id", null) : d.eq("run_id", runId);
          await run(d);
        }
      }
      for (const part of chunk(deduped, WRITE_CHUNK)) {
        await run(db.from(T.totals).insert(part.map((r) => own({ run_id: runId, metric: r.metric, company: r.company, old_amount: r.old_amount, new_amount: r.new_amount }, projectId))));
      }
    },

    async addJobs(jobs) {
      for (const pid of new Set(jobs.map((j) => j.project_id))) await owned(pid);
      for (const j of jobs) if (j.run_id) await ownedRun(j.project_id, j.run_id);
      for (const part of chunk(jobs, WRITE_CHUNK)) {
        // Every row names every column: PostgREST fills a missing key of a bulk insert with null, not with the default.
        await run(db.from(T.jobs).insert(part.map((j) => ({
          tenant_id: tenantId, project_id: j.project_id, run_id: j.run_id ?? null, kind: j.kind, worker: j.worker, object: j.object ?? null, company: j.company ?? null,
          metric: j.metric ?? null, not_before: j.not_before ?? iso(), state: j.state ?? {},
        }))));
      }
    },
    async jobs(projectId, q) {
      return all(T.jobs, projectId, ["seq"], toJob, (b) => {
        let x = b;
        if (q?.run_id !== undefined) x = q.run_id === null ? x.is("run_id", null) : x.eq("run_id", q.run_id);
        if (q?.status?.length) x = x.in("status", q.status);
        return x;
      });
    },
    async claimJob(projectId, worker, leaseSeconds) {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const nowMs = now().getTime();
        const open = rows(await run<unknown[]>(scope(T.jobs, projectId).in("status", ["queued", "leased"]).order("seq").limit(1)));
        const first = open[0] ? toJob(open[0]) : undefined;
        if (!mayClaim(first, worker, nowMs)) return null;
        // Two ticks may have read the same row. Only the one whose update still finds it as read (same status, lease end and attempts) gets a row back.
        // A server job found still leased was cut off before it could save: counted, so a step that never fits in one call stops instead of running forever.
        const cut = first.status === "leased" && worker === "server" ? { state: { ...first.state, cut: (first.state.cut ?? 0) + 1 } } : {};
        const won = rows(await run<unknown[]>(db.from(T.jobs).update({ status: "leased", attempts: first.attempts + 1, not_before: new Date(nowMs + leaseSeconds * 1000).toISOString(), ...cut })
          .eq("tenant_id", tenantId).eq("project_id", projectId).eq("id", first.id).eq("status", first.status).eq("not_before", first.not_before).eq("attempts", first.attempts).select("*")));
        if (won.length) return toJob(won[0]);
      }
      return null;
    },
    async finishJob(id, patch) {
      const body: Record<string, unknown> = { status: patch.status };
      if (patch.message !== undefined) body.message = patch.message;
      if (patch.state !== undefined) body.state = patch.state;
      if (patch.not_before !== undefined) body.not_before = patch.not_before;
      else if (patch.status === "queued") body.not_before = iso();
      // A job somebody stopped while it ran stays stopped.
      await run(db.from(T.jobs).update(body).eq("tenant_id", tenantId).eq("id", id).neq("status", "stopped"));
    },
    async stopJobs(projectId, runId) {
      let q = db.from(T.jobs).update({ status: "stopped" }).eq("tenant_id", tenantId).eq("project_id", projectId).in("status", ["queued", "leased"]);
      if (runId !== undefined) q = runId === null ? q.is("run_id", null) : q.eq("run_id", runId);
      await run(q);
    },
    async projectsWithWork() {
      const r = await fetchAllRows<{ project_id: string }>((from, to) => db.from(T.jobs).select("project_id").eq("tenant_id", tenantId).eq("worker", "server").in("status", ["queued", "leased"]).order("seq").range(from, to) as never);
      return [...new Set(r.map((x) => x.project_id))];
    },

    async clearData(projectId) {
      await store.stopJobs(projectId);
      for (const table of [T.records, T.values, T.targetValues, T.bridges]) {
        await run(db.from(table).delete().eq("tenant_id", tenantId).eq("project_id", projectId));
      }
      await run(db.from(T.systems).update({ secrets: null, updated_at: iso() }).eq("tenant_id", tenantId).eq("project_id", projectId));
      await run(db.from(T.objects).update({ columns: [], total: 0, ready: 0, waiting: 0, loaded: 0, failed: 0, read_at: null }).eq("tenant_id", tenantId).eq("project_id", projectId));
    },
  };
  return store;
}

/** Looks a bridge up by the hash of its token, in every workspace: the program that calls only has the token. The row says whose it is. */
export async function findBridgeByTokenHash(db: SupabaseClient, hash: string): Promise<BridgeRow | null> {
  const { data, error } = await db.from(T.bridges).select("*").eq("token_hash", hash).maybeSingle();
  if (error) throw Object.assign(new Error(error.message), { code: error.code });
  if (!data) return null;
  const r = data as Record<string, unknown>;
  return {
    id: r.id as string, tenant_id: r.tenant_id as string, project_id: r.project_id as string, token_hash: r.token_hash as string, last_seen_at: text(r.last_seen_at),
    version: text(r.version), machine: text(r.machine), schema: (r.schema ?? null) as BridgeRow["schema"], revoked_at: text(r.revoked_at), created_at: r.created_at as string,
  };
}

