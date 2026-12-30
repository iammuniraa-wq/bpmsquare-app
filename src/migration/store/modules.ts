import type { SupabaseClient } from "@supabase/supabase-js";
import type { SourceRow } from "../contract";
import { notYourProject } from "./shared";
import { blankEvidence, blankStep, isDecisionKey, THERE_ROW_CAP, type EvidenceRow, type FileRow, type ModuleStore, type StepEvidence, type StepPatch, type StoredDecision, type ThereSnapshot } from "../modules/store";
import type { Answer, AnswerSource, StepRow } from "../modules/types";

// The ModuleStore on Supabase. dm_module_* have RLS on and no policy: this runs on the service-role client, so EVERY query names tenant_id and
// project_id, and a project id is looked up WITH the tenant before anything is written under it (MULTI_TENANT_GUARDRAILS.md).

export type ModuleStoreOptions = { seal(text: string): string; unseal(text: string): string; now?: () => Date };
type DbError = { code?: string; message: string };
type Res<T> = { data: T | null; error: DbError | null };

const T = { files: "dm_module_files", answers: "dm_module_answers", steps: "dm_module_steps", projects: "dm_projects" } as const;
const STEP_COLS = "step,status,file_name,columns,row_count,mapping,proposal,model,checked,extra,done_by,done_at";
const text = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
/** The columns migration 0287 adds, read in their own selects so a database where it has not run still serves every older call. */
const NEW_STEP_COLS = "source_sealed,source_at,source_count,there_sealed,there_at";
const NEW_ANSWER_COLS = "detail,later_at";
const isMissingColumn = (e: unknown): boolean => ["42703", "PGRST204"].includes((e as { code?: string } | null)?.code ?? "");

export function supabaseModuleStore(db: SupabaseClient, tenantId: string, opts: ModuleStoreOptions): ModuleStore {
  const now = opts.now ?? (() => new Date());
  const iso = (): string => now().toISOString();
  const run = async <R>(p: PromiseLike<Res<R>>): Promise<R> => {
    const { data, error } = await p;
    if (error) throw Object.assign(new Error(error.message), { code: error.code });
    return data as R;
  };
  const verified = new Set<string>();
  const owned = async (projectId: string): Promise<void> => {
    if (verified.has(projectId)) return;
    const row = await run<{ id: string } | null>(db.from(T.projects).select("id").eq("tenant_id", tenantId).eq("id", projectId).maybeSingle());
    if (!row) throw notYourProject();
    verified.add(projectId);
  };
  const scope = (table: string, projectId: string, cols = "*") => db.from(table).select(cols).eq("tenant_id", tenantId).eq("project_id", projectId);
  const own = (extra: Record<string, unknown>, projectId: string) => ({ ...extra, tenant_id: tenantId, project_id: projectId });
  const list = (r: unknown): Record<string, unknown>[] => (Array.isArray(r) ? (r as Record<string, unknown>[]) : []);

  const toFile = (r: Record<string, unknown>): FileRow => ({
    id: r.id as string, name: r.name as string, kind: r.kind as FileRow["kind"], size: Number(r.size ?? 0), module: text(r.module), step: text(r.step), row_count: Number(r.row_count ?? 0),
    columns: (r.columns ?? []) as string[], summary: (r.summary ?? {}) as FileRow["summary"], created_at: r.created_at as string,
  });
  const toStep = (r: Record<string, unknown>): StepRow => ({
    step: r.step as string, status: r.status as StepRow["status"], file_name: text(r.file_name), columns: (r.columns ?? []) as string[], row_count: Number(r.row_count ?? 0),
    mapping: (r.mapping ?? []) as StepRow["mapping"], proposal: (r.proposal ?? null) as StepRow["proposal"], model: (r.model ?? null) as StepRow["model"],
    checked: (r.checked ?? null) as StepRow["checked"], extra: (r.extra ?? {}) as StepRow["extra"], done_by: text(r.done_by), done_at: text(r.done_at),
  });
  const toAnswer = (r: Record<string, unknown>): Answer => ({ key: r.key as string, value: text(r.value), source: (r.source ?? { kind: "user" }) as AnswerSource });

  const store: ModuleStore = {
    async files(projectId) {
      await owned(projectId);
      return list(await run(scope(T.files, projectId).order("created_at").order("name") as never)).map(toFile);
    },
    async saveFile(projectId, f, by) {
      await owned(projectId);
      const r = await run<Record<string, unknown>>(db.from(T.files).upsert(own({
        name: f.name, kind: f.kind, size: f.size, module: f.module, step: f.step, row_count: f.row_count, columns: f.columns, summary: f.summary, created_by: by, created_at: iso(),
      }, projectId), { onConflict: "project_id,name" }).select("*").single());
      return toFile(r);
    },
    async deleteFile(projectId, id) {
      await owned(projectId);
      const r = await run<Record<string, unknown> | null>(db.from(T.files).delete().eq("tenant_id", tenantId).eq("project_id", projectId).eq("id", id).select("*").maybeSingle());
      return r ? toFile(r) : null;
    },

    async answers(projectId, module) {
      await owned(projectId);
      return list(await run(scope(T.answers, projectId, "key,value,source").eq("module", module).order("key") as never)).filter((r) => !isDecisionKey(String(r.key))).map(toAnswer);
    },
    async saveAnswer(projectId, module, a, by) {
      await owned(projectId);
      await run(db.from(T.answers).upsert(own({ module, key: a.key, value: a.value, source: a.source, answered_by: by, answered_at: iso() }, projectId), { onConflict: "project_id,module,key" }));
    },
    async deleteAnswer(projectId, module, key) {
      await owned(projectId);
      await run(db.from(T.answers).delete().eq("tenant_id", tenantId).eq("project_id", projectId).eq("module", module).eq("key", key));
    },
    async deleteAnswersOfFile(projectId, file) {
      await owned(projectId);
      await run(db.from(T.answers).delete().eq("tenant_id", tenantId).eq("project_id", projectId).eq("source->>file", file));
    },

    async steps(projectId, module) {
      await owned(projectId);
      return list(await run(scope(T.steps, projectId, STEP_COLS).eq("module", module).order("step") as never)).map(toStep);
    },
    async step(projectId, module, step) {
      await owned(projectId);
      const r = await run<Record<string, unknown> | null>(scope(T.steps, projectId, STEP_COLS).eq("module", module).eq("step", step).maybeSingle() as never);
      return r ? toStep(r) : null;
    },
    async saveStep(projectId, module, step, patch: StepPatch) {
      await owned(projectId);
      await run(db.from(T.steps).upsert(own({ module, step, ...patch, updated_at: iso() }, projectId), { onConflict: "project_id,module,step" }));
    },
    async rows(projectId, module, step) {
      await owned(projectId);
      const r = await run<{ rows_sealed: string | null } | null>(scope(T.steps, projectId, "rows_sealed").eq("module", module).eq("step", step).maybeSingle() as never);
      return r?.rows_sealed ? (JSON.parse(opts.unseal(r.rows_sealed)) as SourceRow[]) : [];
    },
    async putRows(projectId, module, step, p) {
      await owned(projectId);
      await run(db.from(T.steps).upsert(own({
        module, step, file_name: p.file_name, columns: p.columns, row_count: p.rows.length, rows_sealed: opts.seal(JSON.stringify(p.rows)), checked: null, status: "todo", done_by: null, done_at: null, updated_at: iso(),
      }, projectId), { onConflict: "project_id,module,step" }));
    },
    async clearStep(projectId, module, step) {
      await owned(projectId);
      const old = await store.step(projectId, module, step);
      if (!old) return;
      const b = blankStep(step);
      await run(db.from(T.steps).update({
        status: b.status, file_name: null, columns: [], row_count: 0, rows_sealed: null, mapping: [], proposal: null, model: null, checked: null, done_by: null, done_at: null,
        extra: { ticks: old.extra.ticks, gl: old.extra.gl }, updated_at: iso(),
      }).eq("tenant_id", tenantId).eq("project_id", projectId).eq("module", module).eq("step", step));
    },

    async pending(projectId) {
      await owned(projectId);
      for (const [table, cols] of [[T.steps, NEW_STEP_COLS], [T.answers, NEW_ANSWER_COLS]] as const) {
        try {
          await run(scope(table, projectId, cols).limit(1) as never);
        } catch (e) {
          if (isMissingColumn(e)) return "0287";
          throw e;
        }
      }
      return null;
    },
    async evidences(projectId) {
      await owned(projectId);
      const out: Record<string, StepEvidence> = {};
      for (const r of list(await run(scope(T.steps, projectId, `module,step,${NEW_STEP_COLS}`) as never))) {
        if (!r.source_sealed && !r.there_sealed && r.source_count === null) continue;
        out[`${r.module}:${r.step}`] = {
          source: r.source_sealed ? (JSON.parse(opts.unseal(String(r.source_sealed))) as EvidenceRow[]) : null,
          source_at: text(r.source_at), source_count: r.source_count === null || r.source_count === undefined ? null : Number(r.source_count),
          there: r.there_sealed ? (JSON.parse(opts.unseal(String(r.there_sealed))) as Record<string, ThereSnapshot>) : {}, there_at: text(r.there_at),
        };
      }
      return out;
    },
    async putSource(projectId, module, step, p) {
      await owned(projectId);
      await run(db.from(T.steps).upsert(own({
        module, step, source_sealed: p.rows === null ? null : opts.seal(JSON.stringify(p.rows)), source_at: iso(), source_count: p.count, updated_at: iso(),
      }, projectId), { onConflict: "project_id,module,step" }));
    },
    async putThere(projectId, module, step, key, rows) {
      await owned(projectId);
      const old = await run<{ there_sealed: string | null } | null>(scope(T.steps, projectId, "there_sealed").eq("module", module).eq("step", step).maybeSingle() as never);
      const there: Record<string, ThereSnapshot> = old?.there_sealed ? (JSON.parse(opts.unseal(old.there_sealed)) as Record<string, ThereSnapshot>) : blankEvidence().there;
      const at = iso();
      there[key] = { at, count: rows.length, rows: rows.length > THERE_ROW_CAP ? null : rows };
      await run(db.from(T.steps).upsert(own({ module, step, there_sealed: opts.seal(JSON.stringify(there)), there_at: at, updated_at: iso() }, projectId), { onConflict: "project_id,module,step" }));
    },
    async clearEvidence(projectId, module, step) {
      await owned(projectId);
      await run(db.from(T.steps).update({ source_sealed: null, source_at: null, source_count: null, there_sealed: null, there_at: null, updated_at: iso() }).eq("tenant_id", tenantId).eq("project_id", projectId).eq("module", module).eq("step", step));
    },
    async decisions(projectId) {
      await owned(projectId);
      const rows = list(await run(scope(T.answers, projectId, `module,key,value,answered_by,answered_at,${NEW_ANSWER_COLS}`).order("answered_at").order("key") as never));
      return rows
        .filter((r) => isDecisionKey(String(r.key)) || r.detail !== null || r.later_at !== null)
        .map((r): StoredDecision => ({ module: String(r.module), key: String(r.key), value: text(r.value), detail: (r.detail ?? null) as StoredDecision["detail"], answered_by: text(r.answered_by), answered_at: String(r.answered_at), later_at: text(r.later_at) }));
    },
    async putDecision(projectId, module, key, d, by) {
      await owned(projectId);
      await run(db.from(T.answers).upsert(own({ module, key, value: d.value, source: { kind: "user" }, detail: d.detail, later_at: null, answered_by: by, answered_at: iso() }, projectId), { onConflict: "project_id,module,key" }));
    },
    async putLater(projectId, module, key, by) {
      await owned(projectId);
      const old = await run<{ value: string | null } | null>(scope(T.answers, projectId, "value").eq("module", module).eq("key", key).maybeSingle() as never);
      if (old && old.value !== null) return;
      await run(db.from(T.answers).upsert(own({ module, key, value: null, source: { kind: "user" }, detail: null, later_at: iso(), answered_by: by, answered_at: iso() }, projectId), { onConflict: "project_id,module,key" }));
    },
  };
  return store;
}
