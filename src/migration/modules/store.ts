import type { Scalar, SourceRow, Store } from "../contract";
import type { DecisionDetail } from "./cardTypes";
import type { Answer, StepExtra, StepRow } from "./types";

// Where a project's module files, answers and step states are kept. Bound to one workspace, like Store; a project of another workspace is "not found".

export type FileRow = {
  id: string; name: string; kind: "requirements" | "data" | "other"; size: number;
  module: string | null; step: string | null; row_count: number; columns: string[];
  summary: FileSummary; created_at: string;
};
export type FileSummary = {
  pages?: number | null; sections?: { number: string; title: string; module: string }[]; taken?: number; refused?: number;
  /** A requirements document: the mark of the questions it was read against, and where its bytes are kept. */
  questions?: string; path?: string;
  /** A file read from a link: the address sealed (never sent to the browser), its host and the store's name. */
  link?: string; host?: string; store?: string;
  /** A by-hand item's file: the item, and its first lines. */
  item?: string; sample?: string[];
  /** A data file that could not be placed, or an entry of a zip that was skipped, and why. */
  note?: string | null;
};
export type EvidenceRow = Record<string, Scalar>;
/** What one target company held when it was read. `rows` is null above the cap: only the count is kept then. */
export type ThereSnapshot = { at: string; count: number; rows: EvidenceRow[] | null };
/** What was read from D365 for one item (docs/design/migration-2050.md section 7). `source` null = never read. */
export type StepEvidence = { source: EvidenceRow[] | null; source_at: string | null; source_count: number | null; there: Record<string, ThereSnapshot>; there_at: string | null };
export const THERE_ROW_CAP = 5000;
export const blankEvidence = (): StepEvidence => ({ source: null, source_at: null, source_count: null, there: {}, there_at: null });
/** One row of dm_module_answers that is a card decision, or a card put off. `key` is the question key of a "decide" card, else "c:" + the card id. */
export type StoredDecision = { module: string; key: string; value: string | null; detail: DecisionDetail | null; answered_by: string | null; answered_at: string; later_at: string | null };
/** True for the keys the building uses for decisions that are not question answers. */
export const isDecisionKey = (key: string): boolean => key.startsWith("c:");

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

  // ---- the building (migration 0287) ----------------------------------------------------------------------------------------------
  /** "0287" while the columns of that migration are missing, else null. */
  pending(projectId: string): Promise<string | null>;
  /** Every item that has something read, by "module:step". */
  evidences(projectId: string): Promise<Record<string, StepEvidence>>;
  /** The source company's records of an item; `rows` null keeps only the count. */
  putSource(projectId: string, module: string, step: string, p: { rows: EvidenceRow[] | null; count: number }): Promise<void>;
  /** What one target company holds, under `key` ("test:NEW1"). Above THERE_ROW_CAP only the count is kept. */
  putThere(projectId: string, module: string, step: string, key: string, rows: EvidenceRow[]): Promise<void>;
  /** Everything read of an item goes away: the source company's records and what each target company held. */
  clearEvidence(projectId: string, module: string, step: string): Promise<void>;
  /** The card decisions and the cards put off, oldest first. */
  decisions(projectId: string): Promise<StoredDecision[]>;
  /** Replaces the row of this key; clears "later". */
  putDecision(projectId: string, module: string, key: string, d: { value: string; detail: DecisionDetail | null }, by: string | null): Promise<void>;
  /** The card is put off; an answered one is not touched. */
  putLater(projectId: string, module: string, key: string, by: string | null): Promise<void>;
}

export const blankStep = (step: string): StepRow => ({
  step, status: "todo", file_name: null, columns: [], row_count: 0, mapping: [], proposal: null, model: null, checked: null, extra: {} as StepExtra, done_by: null, done_at: null,
});

const clone = <T>(v: T): T => structuredClone(v);

/** For tests of the API and the screens. The project is looked up in the base store, so another workspace's id is "not found". `pending: true` behaves like a database where 0287 has not run. */
export function memoryModuleStore(base: Store, now: () => Date = () => new Date(), o: { pending?: boolean } = {}): ModuleStore {
  type AnsRow = Answer & { detail: DecisionDetail | null; later_at: string | null; by: string | null; at: string };
  const files = new Map<string, FileRow[]>();
  const answers = new Map<string, AnsRow[]>();
  const steps = new Map<string, StepRow[]>();
  const data = new Map<string, SourceRow[]>();
  const evidence = new Map<string, StepEvidence>();
  const owned = async (projectId: string): Promise<void> => {
    if (!(await base.project(projectId))) throw Object.assign(new Error("Project not found"), { code: "project" });
  };
  const needs0287 = (): void => {
    if (o.pending) throw Object.assign(new Error("column dm_module_steps.source_sealed does not exist"), { code: "42703" });
  };
  const k = (...p: string[]): string => p.join("\u0001");
  const plain = (r: AnsRow): Answer => ({ key: r.key, value: r.value, source: r.source });
  const put = (projectId: string, module: string, row: AnsRow): void => {
    const list = (answers.get(k(projectId, module)) ?? []).filter((x) => x.key !== row.key);
    answers.set(k(projectId, module), [...list, clone(row)]);
  };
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
      return (answers.get(k(projectId, module)) ?? []).filter((r) => !isDecisionKey(r.key)).map((r) => clone(plain(r)));
    },
    async saveAnswer(projectId, module, a, by) {
      await owned(projectId);
      const old = (answers.get(k(projectId, module)) ?? []).find((x) => x.key === a.key);
      put(projectId, module, { ...clone(a), detail: old?.detail ?? null, later_at: old?.later_at ?? null, by, at: now().toISOString() });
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

    async pending(projectId) {
      await owned(projectId);
      return o.pending ? "0287" : null;
    },
    async evidences(projectId) {
      await owned(projectId);
      needs0287();
      const out: Record<string, StepEvidence> = {};
      for (const [key, v] of evidence) if (key.startsWith(`${projectId}\u0001`)) out[key.split("\u0001").slice(1).join(":")] = clone(v);
      return out;
    },
    async putSource(projectId, module, step, p) {
      await owned(projectId);
      needs0287();
      const old = evidence.get(k(projectId, module, step)) ?? blankEvidence();
      evidence.set(k(projectId, module, step), { ...old, source: p.rows === null ? null : clone(p.rows), source_at: now().toISOString(), source_count: p.count });
    },
    async putThere(projectId, module, step, key, rows) {
      await owned(projectId);
      needs0287();
      const old = evidence.get(k(projectId, module, step)) ?? blankEvidence();
      const at = now().toISOString();
      evidence.set(k(projectId, module, step), { ...old, there: { ...old.there, [key]: { at, count: rows.length, rows: rows.length > THERE_ROW_CAP ? null : clone(rows) } }, there_at: at });
    },
    async clearEvidence(projectId, module, step) {
      await owned(projectId);
      needs0287();
      evidence.delete(k(projectId, module, step));
    },
    async decisions(projectId) {
      await owned(projectId);
      needs0287();
      const out: StoredDecision[] = [];
      for (const [key, list] of answers) {
        if (!key.startsWith(`${projectId}\u0001`)) continue;
        const module = key.split("\u0001")[1];
        for (const r of list) if (isDecisionKey(r.key) || r.detail !== null || r.later_at !== null) out.push({ module, key: r.key, value: r.value, detail: clone(r.detail), answered_by: r.by, answered_at: r.at, later_at: r.later_at });
      }
      return out.sort((a, b) => a.answered_at.localeCompare(b.answered_at) || a.key.localeCompare(b.key));
    },
    async putDecision(projectId, module, key, d, by) {
      await owned(projectId);
      needs0287();
      put(projectId, module, { key, value: d.value, source: { kind: "user" }, detail: clone(d.detail), later_at: null, by, at: now().toISOString() });
    },
    async putLater(projectId, module, key, by) {
      await owned(projectId);
      needs0287();
      const old = (answers.get(k(projectId, module)) ?? []).find((x) => x.key === key);
      if (old && old.value !== null) return;
      put(projectId, module, { key, value: null, source: { kind: "user" }, detail: null, later_at: now().toISOString(), by, at: now().toISOString() });
    },
  };
}
