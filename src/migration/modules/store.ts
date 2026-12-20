import type { SourceRow, Store } from "../contract";
import type { Answer, StepExtra, StepRow } from "./types";

// Where a project's module files, answers and step states are kept. Bound to one workspace, like Store; a project of another workspace is "not found".

export type FileRow = {
  id: string; name: string; kind: "requirements" | "data" | "other"; size: number;
  module: string | null; step: string | null; row_count: number; columns: string[];
  summary: FileSummary; created_at: string;
};
export type FileSummary = {
  pages?: number | null; sections?: { number: string; title: string; module: string }[]; taken?: number; refused?: number;
  /** A data file that could not be placed, or an entry of a zip that was skipped, and why. */
  note?: string | null;
};
export type StepPatch = Partial<Pick<StepRow, "status" | "file_name" | "columns" | "row_count" | "mapping" | "proposal" | "model" | "checked" | "extra" | "done_by" | "done_at">>;

export interface ModuleStore {
  files(projectId: string): Promise<FileRow[]>;
  /** Insert or replace by name. */
  saveFile(projectId: string, f: Omit<FileRow, "id" | "created_at">, by: string | null): Promise<FileRow>;
  deleteFile(projectId: string, id: string): Promise<FileRow | null>;

  answers(projectId: string, module: string): Promise<Answer[]>;
  saveAnswer(projectId: string, module: string, a: Answer, by: string | null): Promise<void>;
  deleteAnswer(projectId: string, module: string, key: string): Promise<void>;
  /** Removes the answers (and hints) that came from this file. */
  deleteAnswersOfFile(projectId: string, file: string): Promise<void>;

  steps(projectId: string, module: string): Promise<StepRow[]>;
  step(projectId: string, module: string, step: string): Promise<StepRow | null>;
  /** Creates the row when there is none; only the named fields change. */
  saveStep(projectId: string, module: string, step: string, patch: StepPatch): Promise<void>;
  rows(projectId: string, module: string, step: string): Promise<SourceRow[]>;
  putRows(projectId: string, module: string, step: string, p: { file_name: string; columns: string[]; rows: SourceRow[] }): Promise<void>;
  /** The data of a step goes away (file, mapping, check, approval); its ticks and typed figures stay. */
  clearStep(projectId: string, module: string, step: string): Promise<void>;
}

export const blankStep = (step: string): StepRow => ({
  step, status: "todo", file_name: null, columns: [], row_count: 0, mapping: [], proposal: null, model: null, checked: null, extra: {} as StepExtra, done_by: null, done_at: null,
});

const clone = <T>(v: T): T => structuredClone(v);

/** For tests of the API and the screens. The project is looked up in the base store, so another workspace's id is "not found". */
export function memoryModuleStore(base: Store, now: () => Date = () => new Date()): ModuleStore {
  const files = new Map<string, FileRow[]>();
  const answers = new Map<string, Answer[]>();
  const steps = new Map<string, StepRow[]>();
  const data = new Map<string, SourceRow[]>();
  const owned = async (projectId: string): Promise<void> => {
    if (!(await base.project(projectId))) throw Object.assign(new Error("Project not found"), { code: "project" });
  };
  const k = (...p: string[]): string => p.join("\u0001");
  return {
    async files(projectId) {
      await owned(projectId);
      return clone(files.get(projectId) ?? []);
    },
    async saveFile(projectId, f, _by) {
      await owned(projectId);
      const list = (files.get(projectId) ?? []).filter((x) => x.name !== f.name);
      const row: FileRow = { ...clone(f), id: globalThis.crypto.randomUUID(), created_at: now().toISOString() };
      files.set(projectId, [...list, row]);
      return clone(row);
    },
    async deleteFile(projectId, id) {
      await owned(projectId);
      const list = files.get(projectId) ?? [];
      const hit = list.find((x) => x.id === id) ?? null;
      files.set(projectId, list.filter((x) => x.id !== id));
      return hit ? clone(hit) : null;
    },
    async answers(projectId, module) {
      await owned(projectId);
      return clone(answers.get(k(projectId, module)) ?? []);
    },
    async saveAnswer(projectId, module, a) {
      await owned(projectId);
      const list = (answers.get(k(projectId, module)) ?? []).filter((x) => x.key !== a.key);
      answers.set(k(projectId, module), [...list, clone(a)]);
    },
    async deleteAnswer(projectId, module, key) {
      await owned(projectId);
      answers.set(k(projectId, module), (answers.get(k(projectId, module)) ?? []).filter((x) => x.key !== key));
    },
    async deleteAnswersOfFile(projectId, file) {
      await owned(projectId);
      for (const [key, list] of answers) if (key.startsWith(projectId)) answers.set(key, list.filter((a) => !("file" in a.source && a.source.file === file)));
    },
    async steps(projectId, module) {
      await owned(projectId);
      return clone(steps.get(k(projectId, module)) ?? []);
    },
    async step(projectId, module, step) {
      await owned(projectId);
      const r = (steps.get(k(projectId, module)) ?? []).find((x) => x.step === step);
      return r ? clone(r) : null;
    },
    async saveStep(projectId, module, step, patch) {
      await owned(projectId);
      const list = steps.get(k(projectId, module)) ?? [];
      const old = list.find((x) => x.step === step) ?? blankStep(step);
      steps.set(k(projectId, module), [...list.filter((x) => x.step !== step), { ...old, ...clone(patch), step }]);
    },
    async rows(projectId, module, step) {
      await owned(projectId);
      return clone(data.get(k(projectId, module, step)) ?? []);
    },
    async putRows(projectId, module, step, p) {
      await owned(projectId);
      data.set(k(projectId, module, step), clone(p.rows));
      const list = steps.get(k(projectId, module)) ?? [];
      const old = list.find((x) => x.step === step) ?? blankStep(step);
      steps.set(k(projectId, module), [...list.filter((x) => x.step !== step), { ...old, file_name: p.file_name, columns: [...p.columns], row_count: p.rows.length, checked: null, status: "todo", done_by: null, done_at: null }]);
    },
    async clearStep(projectId, module, step) {
      await owned(projectId);
      data.delete(k(projectId, module, step));
      const list = steps.get(k(projectId, module)) ?? [];
      const old = list.find((x) => x.step === step);
      if (old) steps.set(k(projectId, module), [...list.filter((x) => x.step !== step), { ...blankStep(step), extra: { ticks: old.extra.ticks, gl: old.extra.gl } }]);
    },
  };
}
