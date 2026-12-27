import type {
  BridgeRow, CompanyRow, JobRow, ObjectRow, ProjectRow, RecordRow, RunRow, Store, SystemRow, TargetValueRow, TotalRow, ValueRow,
} from "../contract";
import { emptyCounts, lastByKey, mayClaim, nextRef, notYourProject, refValue, runTag, runningError } from "./shared";
import { SEP } from "../contract";

// The whole Store in memory, for tests of the runner, the API and the screens. It follows the same rules as the database:
// unique keys, one running run per project, a child row only for a project of its own tenant.

type TargetValueStored = TargetValueRow;
export type MemoryWorld = {
  projects: ProjectRow[]; systems: SystemRow[]; bridges: BridgeRow[]; companies: CompanyRow[]; objects: ObjectRow[]; values: ValueRow[];
  targetValues: TargetValueStored[]; records: RecordRow[]; runs: RunRow[]; totals: (TotalRow & { id: string })[]; jobs: JobRow[]; seq: number;
};
export const newMemoryWorld = (): MemoryWorld => ({
  projects: [], systems: [], bridges: [], companies: [], objects: [], values: [], targetValues: [], records: [], runs: [], totals: [], jobs: [], seq: 0,
});
export type MemoryOptions = {
  /** Several stores on one world are several workspaces on one database. */
  world?: MemoryWorld;
  now?: () => Date;
};
export type MemoryStore = Store;
/** Cross-workspace by design: the bridge program only has its token. The row says whose it is. */
export function findMemoryBridge(world: MemoryWorld, hash: string): BridgeRow | null {
  const b = world.bridges.find((x) => x.token_hash === hash);
  return b ? structuredClone(b) : null;
}

const clone = <T>(v: T): T => structuredClone(v);
const byId = (a: { id: string }, b: { id: string }): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const uuid = (): string => globalThis.crypto.randomUUID();

export function memoryStore(tenantId: string, options: MemoryOptions = {}): MemoryStore {
  const w = options.world ?? newMemoryWorld();
  const now = options.now ?? (() => new Date());
  const iso = (): string => now().toISOString();

  const project = (id: string): ProjectRow | undefined => w.projects.find((p) => p.id === id && p.tenant_id === tenantId);
  const owned = (projectId: string): ProjectRow => {
    const p = project(projectId);
    if (!p) throw notYourProject();
    return p;
  };
  const mine = <T extends { tenant_id: string; project_id: string }>(rows: T[], projectId: string): T[] => rows.filter((r) => r.tenant_id === tenantId && r.project_id === projectId);

  const store: MemoryStore = {
    tenantId,

    async projects() {
      return clone(w.projects.filter((p) => p.tenant_id === tenantId).sort((a, b) => (a.created_at === b.created_at ? (a.ref < b.ref ? 1 : -1) : a.created_at < b.created_at ? 1 : -1)));
    },
    async project(id) {
      const p = project(id);
      return p ? clone(p) : null;
    },
    async createProject(p) {
      const at = iso();
      const row: ProjectRow = {
        id: uuid(), tenant_id: tenantId, ref: nextRef(w.projects.filter((x) => x.tenant_id === tenantId).map((x) => x.ref)), name: p.name, kind: p.kind,
        source_type: p.source_type, target_type: p.target_type, access: p.access, stage: "setup", cutover: p.cutover ?? null, options: clone(p.options ?? {}),
        signed_off_by: null, signed_off_at: null, signed_off_run: null, created_by: p.created_by ?? null, created_at: at, updated_at: at,
      };
      w.projects.push(row);
      return clone(row);
    },
    async updateProject(id, patch) {
      const p = project(id);
      if (p) Object.assign(p, clone(patch), { updated_at: iso() });
    },
    async deleteProject(id) {
      if (!project(id)) return;
      const keep = <T extends { project_id: string }>(rows: T[]): T[] => rows.filter((r) => r.project_id !== id);
      w.projects = w.projects.filter((p) => p.id !== id);
      w.systems = keep(w.systems); w.bridges = keep(w.bridges); w.companies = keep(w.companies); w.objects = keep(w.objects); w.values = keep(w.values);
      w.targetValues = keep(w.targetValues); w.records = keep(w.records); w.runs = keep(w.runs); w.totals = keep(w.totals); w.jobs = keep(w.jobs);
    },

    async systems(projectId) {
      return clone(mine(w.systems, projectId));
    },
    async saveSystem(projectId, role, patch) {
      const p = owned(projectId);
      const row = w.systems.find((s) => s.project_id === projectId && s.role === role);
      if (row) {
        Object.assign(row, clone(patch));
        return;
      }
      w.systems.push({
        id: uuid(), tenant_id: tenantId, project_id: projectId, role, product: patch.product ?? (role === "source" ? p.source_type : p.target_type),
        config: clone(patch.config ?? {}), secrets: patch.secrets ?? null, status: patch.status ?? "new", message: patch.message ?? null,
        checked_at: patch.checked_at ?? null, info: clone(patch.info ?? {}),
      });
    },

    async bridge(projectId) {
      const rows = mine(w.bridges, projectId).filter((b) => !b.revoked_at).sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
      return rows[0] ? clone(rows[0]) : null;
    },
    async createBridge(projectId, tokenHash) {
      owned(projectId);
      if (w.bridges.some((b) => b.token_hash === tokenHash)) throw Object.assign(new Error("duplicate key value violates unique constraint"), { code: "23505" });
      const at = iso();
      for (const b of mine(w.bridges, projectId)) if (!b.revoked_at) b.revoked_at = at;
      const row: BridgeRow = {
        id: uuid(), tenant_id: tenantId, project_id: projectId, token_hash: tokenHash, last_seen_at: null, version: null, machine: null, schema: null, revoked_at: null, created_at: at,
      };
      w.bridges.push(row);
      return clone(row);
    },
    async updateBridge(id, patch) {
      const b = w.bridges.find((x) => x.id === id && x.tenant_id === tenantId);
      if (b) Object.assign(b, clone(patch));
    },

    async companies(projectId) {
      return clone(mine(w.companies, projectId).sort((a, b) => (a.old_code < b.old_code ? -1 : 1)));
    },
    async saveCompanies(projectId, rows) {
      owned(projectId);
      for (const r of lastByKey(rows, (x) => x.old_code)) {
        const row = w.companies.find((c) => c.project_id === projectId && c.old_code === r.old_code);
        if (row) Object.assign(row, clone(r));
        else w.companies.push({ ...clone(r), id: uuid(), tenant_id: tenantId, project_id: projectId });
      }
    },

    async objects(projectId) {
      return clone(mine(w.objects, projectId).sort((a, b) => (a.object < b.object ? -1 : 1)));
    },
    async saveObject(projectId, object, patch) {
      owned(projectId);
      const row = w.objects.find((o) => o.project_id === projectId && o.object === object);
      if (row) {
        Object.assign(row, clone(patch));
        return;
      }
      w.objects.push({
        id: uuid(), tenant_id: tenantId, project_id: projectId, object, included: true, fields: [], columns: [], total: 0, ready: 0, waiting: 0, loaded: 0, failed: 0, read_at: null, ...clone(patch),
      });
    },

    async values(projectId, list) {
      return clone(mine(w.values, projectId).filter((v) => !list || v.list === list).sort((a, b) => (a.list + SEP + a.old_value < b.list + SEP + b.old_value ? -1 : 1)));
    },
    async saveValues(projectId, rows) {
      owned(projectId);
      for (const r of lastByKey(rows, (x) => x.list + SEP + x.old_value)) {
        const row = w.values.find((v) => v.project_id === projectId && v.list === r.list && v.old_value === r.old_value);
        if (row) Object.assign(row, clone(r));
        else w.values.push({ ...clone(r), id: uuid(), tenant_id: tenantId, project_id: projectId });
      }
    },
    async targetValues(projectId, list) {
      return clone(mine(w.targetValues, projectId).filter((v) => !list || v.list === list).sort((a, b) => (a.list + SEP + a.value < b.list + SEP + b.value ? -1 : 1)));
    },
    async replaceTargetValues(projectId, list, rows) {
      owned(projectId);
      w.targetValues = w.targetValues.filter((v) => !(v.tenant_id === tenantId && v.project_id === projectId && v.list === list));
      for (const r of lastByKey(rows, (x) => x.value)) w.targetValues.push({ tenant_id: tenantId, project_id: projectId, list, value: r.value, label: r.label });
    },

    async putRaw(projectId, object, rows) {
      owned(projectId);
      for (const r of lastByKey(rows, (x) => x.old_company + SEP + x.old_key)) {
        const row = w.records.find((x) => x.project_id === projectId && x.object === object && x.old_company === r.old_company && x.old_key === r.old_key);
        if (row) {
          Object.assign(row, { title: r.title, raw: clone(r.raw), data: null, state: "read", problems: [], new_company: null, new_key: null });
        } else {
          w.records.push({
            id: uuid(), tenant_id: tenantId, project_id: projectId, object, old_company: r.old_company, old_key: r.old_key, new_company: null, new_key: null, title: r.title,
            raw: clone(r.raw), data: null, state: "read", problems: [], loaded_run: null, live_run: null,
          });
        }
      }
    },
    async clearRaw(projectId, object, oldCompany) {
      const here = (r: RecordRow) => r.tenant_id === tenantId && r.project_id === projectId && r.object === object && r.old_company === oldCompany;
      w.records = w.records.filter((r) => !(here(r) && !r.live_run));
      for (const r of w.records) if (here(r)) r.state = "loaded";
    },
    async readRows(projectId, object, oldCompany, keys) {
      const wanted = new Set(keys);
      return new Map(mine(w.records, projectId)
        .filter((r) => r.object === object && r.old_company === oldCompany && r.state === "read" && wanted.has(r.old_key))
        .map((r) => [r.old_key, clone(r.raw)]));
    },
    async records(projectId, q) {
      const needle = (q.search ?? "").trim().toLowerCase();
      return clone(
        mine(w.records, projectId)
          .filter((r) => r.object === q.object)
          .filter((r) => !q.states?.length || q.states.includes(r.state))
          .filter((r) => !q.old_company || r.old_company === q.old_company)
          .filter((r) => !q.new_company || r.new_company === q.new_company)
          .filter((r) => !q.after || r.id > q.after)
          .filter((r) => !needle || r.old_key.toLowerCase().includes(needle) || r.title.toLowerCase().includes(needle))
          .sort(byId)
          .slice(0, Math.max(0, q.limit)),
      );
    },
    async recordsByIds(projectId, ids) {
      const all = new Map(mine(w.records, projectId).map((r) => [r.id, r]));
      return clone(ids.flatMap((id) => (all.has(id) ? [all.get(id) as RecordRow] : [])));
    },
    async updateRecords(projectId, rows) {
      for (const r of rows) {
        const row = w.records.find((x) => x.id === r.id && x.tenant_id === tenantId && x.project_id === projectId);
        if (!row) continue;
        const { id: _id, ...patch } = r;
        Object.assign(row, clone(patch));
      }
    },
    async countRecords(projectId, object) {
      const out = emptyCounts();
      for (const r of mine(w.records, projectId)) if (r.object === object) out[r.state] += 1;
      return out;
    },
    async lookupRefs(projectId, refs) {
      const out = new Map<string, string>();
      const idx = new Map(mine(w.records, projectId).map((r) => [r.object + SEP + r.old_company + SEP + r.old_key, r]));
      for (const ref of refs) {
        const r = idx.get(ref.object + SEP + ref.company + SEP + ref.key);
        const v = r ? refValue(r) : null;
        if (v !== null) out.set(ref.object + SEP + ref.company + SEP + ref.key, v);
      }
      return out;
    },

    async runs(projectId) {
      return clone(mine(w.runs, projectId).sort((a, b) => a.no - b.no));
    },
    async createRun(projectId, p) {
      const proj = owned(projectId);
      const runs = mine(w.runs, projectId);
      if (runs.some((r) => r.status === "running")) throw runningError();
      const no = runs.reduce((m, r) => Math.max(m, r.no), 0) + 1;
      const row: RunRow = {
        id: uuid(), tenant_id: tenantId, project_id: projectId, no, kind: p.kind, status: "running", tag: runTag(proj.ref, p.kind, no), started_at: iso(), finished_at: null,
        loaded: 0, failed: 0, message: null, started_by: p.started_by ?? null,
      };
      w.runs.push(row);
      return clone(row);
    },
    async updateRun(id, patch) {
      const r = w.runs.find((x) => x.id === id && x.tenant_id === tenantId);
      if (r) Object.assign(r, clone(patch));
    },
    async totals(projectId, runId) {
      return clone(
        mine(w.totals, projectId)
          .filter((t) => t.run_id === runId)
          .sort((a, b) => (a.metric + SEP + a.company < b.metric + SEP + b.company ? -1 : 1))
          .map(({ id: _id, ...t }) => t),
      );
    },
    async saveTotals(projectId, runId, rows) {
      owned(projectId);
      if (runId !== null && !w.runs.some((r) => r.id === runId && r.tenant_id === tenantId && r.project_id === projectId)) throw notYourProject();
      for (const r of lastByKey(rows, (x) => x.metric + SEP + x.company)) {
        w.totals = w.totals.filter((t) => !(t.tenant_id === tenantId && t.project_id === projectId && t.run_id === runId && t.metric === r.metric && t.company === r.company));
        w.totals.push({ id: uuid(), tenant_id: tenantId, project_id: projectId, run_id: runId, metric: r.metric, company: r.company, old_amount: r.old_amount, new_amount: r.new_amount });
      }
    },

    async addJobs(jobs) {
      for (const j of jobs) {
        owned(j.project_id);
        if (j.run_id && !w.runs.some((r) => r.id === j.run_id && r.tenant_id === tenantId && r.project_id === j.project_id)) throw notYourProject();
        w.seq += 1;
        w.jobs.push({
          id: uuid(), tenant_id: tenantId, project_id: j.project_id, run_id: j.run_id ?? null, seq: w.seq, kind: j.kind, worker: j.worker, object: j.object ?? null,
          company: j.company ?? null, metric: j.metric ?? null, status: "queued", attempts: 0, not_before: j.not_before ?? iso(), state: clone(j.state ?? {}), message: null,
        });
      }
    },
    async jobs(projectId, q) {
      return clone(
        mine(w.jobs, projectId)
          .filter((j) => q?.run_id === undefined || j.run_id === q.run_id)
          .filter((j) => !q?.status?.length || q.status.includes(j.status))
          .sort((a, b) => a.seq - b.seq),
      );
    },
    async claimJob(projectId, worker, leaseSeconds) {
      const nowMs = now().getTime();
      const first = mine(w.jobs, projectId).filter((j) => j.status === "queued" || j.status === "leased").sort((a, b) => a.seq - b.seq)[0];
      if (!mayClaim(first, worker, nowMs)) return null;
      if (first.status === "leased" && worker === "server") first.state = { ...first.state, cut: (first.state.cut ?? 0) + 1 };
      first.status = "leased";
      first.attempts += 1;
      first.not_before = new Date(nowMs + leaseSeconds * 1000).toISOString();
      return clone(first);
    },
    async finishJob(id, patch) {
      const j = w.jobs.find((x) => x.id === id && x.tenant_id === tenantId);
      if (!j || j.status === "stopped") return;
      j.status = patch.status;
      if (patch.message !== undefined) j.message = patch.message;
      if (patch.state !== undefined) j.state = clone(patch.state);
      if (patch.not_before !== undefined) j.not_before = patch.not_before;
      else if (patch.status === "queued") j.not_before = iso();
    },
    async stopJobs(projectId, runId) {
      for (const j of mine(w.jobs, projectId)) {
        if ((j.status === "queued" || j.status === "leased") && (runId === undefined || j.run_id === runId)) j.status = "stopped";
      }
    },
    async projectsWithWork() {
      return [...new Set(w.jobs.filter((j) => j.tenant_id === tenantId && j.worker === "server" && (j.status === "queued" || j.status === "leased")).map((j) => j.project_id))];
    },

    async clearData(projectId) {
      await store.stopJobs(projectId);
      const gone = <T extends { tenant_id: string; project_id: string }>(rows: T[]): T[] => rows.filter((r) => !(r.tenant_id === tenantId && r.project_id === projectId));
      w.records = gone(w.records); w.values = gone(w.values); w.targetValues = gone(w.targetValues); w.bridges = gone(w.bridges);
      for (const s of mine(w.systems, projectId)) s.secrets = null;
      for (const o of mine(w.objects, projectId)) Object.assign(o, { columns: [], total: 0, ready: 0, waiting: 0, loaded: 0, failed: 0, read_at: null });
    },
  };
  return store;
}

