import type { ObjectId, ProjectRow, SourceRow } from "../contract";
import { FileError, parseFile } from "../sources/files";
import { kindOfName, placeData } from "../modules/classify";
import { MODULE_BY_ID, MODULES, isModuleId } from "../modules/defs";
import { prereqStatus, stepStatus, summarise, loadGate, type Context } from "../modules/engine";
import { coverageRows, loadGroups, notDoneHere } from "../modules/coverage";
import { dataEvidence, docAnswers, mayReplace, sourceChip } from "../modules/evidence";
import { questionsPrint, READ_SCHEMA, READ_SYSTEM, readPrompt, sectionsOf } from "../modules/ai";
import { isShared } from "../modules/copy";
import { exactMapping, fieldsOf, mergeRules } from "../modules/entity";
import { closeGates, mayRead } from "../modules/gate";
import { unzip, ZipError } from "../modules/unzip";
import type { FileRow, ModuleStore } from "../modules/store";
import type { Answer, ModuleDef, StepDef, StepRow } from "../modules/types";
import type { FileView, Intake, ModuleCard, ModulesView, ModuleView, NotDoneItem, PrereqView, QuestionView, StepView, WhatView } from "../modules/views";
import type { ApiDeps } from "./deps";
import { ApiError, idParam, list, oneOf, readJson, str } from "./http";
import { assertChangeable, assertOpen, projectOf, runningRun } from "./guard";
import * as files from "./files";
import { objectView } from "./view";
import { OBJECT_BY_ID } from "../model/objects";
import { MAX_FILE_BYTES } from "./files";

// The Modules tab of a project: the files dropped on it, the module of each, its questions and steps. The steps that load data call the
// existing object paths (upload, check, run); the module only decides the order and says when a step may go on.

export const MAX_DOC = 25 * 1024 * 1024;

export function modulesOf(deps: ApiDeps): ModuleStore {
  if (!deps.modules) throw new ApiError(503, "Modules are not available here");
  return deps.modules;
}

export async function moduleOf(deps: ApiDeps, id: string, moduleText: string | undefined): Promise<{ p: ProjectRow; def: ModuleDef; store: ModuleStore }> {
  const p = await projectOf(deps.store, id);
  if (!isModuleId(moduleText)) throw new ApiError(404, "Module not found");
  const def = MODULE_BY_ID[moduleText];
  if (!def.available) throw new ApiError(404, `${def.label} is not built yet`);
  return { p, def, store: modulesOf(deps) };
}

export const stepOf = (def: ModuleDef, stepText: string | undefined): StepDef => {
  const s = def.steps.find((x) => x.id === stepText);
  if (!s) throw new ApiError(404, "Step not found");
  return s;
};

/** Everything the engine needs to say what a module's steps are. */
export async function contextOf(deps: ApiDeps, p: ProjectRow, def: ModuleDef, store: ModuleStore): Promise<Context & { rows: Map<string, StepRow> }> {
  const [answers, rows, objects] = await Promise.all([store.answers(p.id, def.id), store.steps(p.id, def.id), deps.store.objects(p.id)]);
  const adapter = deps.runner.targets[p.target_type];
  const skipped = new Map<string, number>();
  // Counted only where the stored counts do not add up: something is left out, or not checked yet.
  for (const o of objects) if (o.total > o.ready + o.waiting + o.loaded + o.failed) skipped.set(o.object, (await deps.store.countRecords(p.id, o.object)).skipped);
  return {
    answers: new Map(answers.map((a) => [a.key, a])),
    steps: new Map(rows.map((r) => [r.step, r])),
    rows: new Map(rows.map((r) => [r.step, r])),
    objects: new Map(objects.map((o) => [o.object, { ...objectView(OBJECT_BY_ID[o.object], o, adapter.supports(o.object)), skipped: skipped.get(o.object) ?? 0 }])),
    cutover: p.cutover,
  };
}

const text = (e: unknown): string => (e instanceof Error ? e.message : "The file could not be read");

// ---- the list ---------------------------------------------------------------------------------------------------------------------------

const stepLabel = (module: string | null, step: string | null): string | null => {
  const def = module && isModuleId(module) ? MODULE_BY_ID[module] : null;
  return def && step ? def.steps.find((s) => s.id === step)?.label ?? null : null;
};
const fileView = (f: FileRow): FileView => ({
  id: f.id, name: f.name, kind: f.kind, size: f.size, module: f.module, step: f.step, step_label: stepLabel(f.module, f.step), rows: f.row_count, columns: f.columns.length, summary: { ...f.summary, path: undefined, link: undefined }, created_at: f.created_at, stored: !!f.summary.path, linked: !!f.summary.link,
});

export async function listModules(deps: ApiDeps, id: string): Promise<ModulesView> {
  const p = await projectOf(deps.store, id);
  const store = modulesOf(deps);
  const files_ = await store.files(p.id);
  const cards: ModuleCard[] = [];
  const sections = files_.filter((f) => f.kind === "requirements").flatMap((f) => f.summary.sections ?? []);
  for (const def of MODULES) {
    const section = sections.find((s) => s.module === def.id)?.number ?? null;
    if (!def.available) {
      cards.push({ id: def.id, label: def.label, frd: def.frd, available: false, target_ok: true, steps: 0, done: 0, open_questions: 0, from_doc: 0, from_data: 0, state: "planned", section });
      continue;
    }
    const ctx = await contextOf(deps, p, def, store);
    const sum = summarise(def, ctx, ctx.rows);
    const started = sum.done > 0 || sum.from_doc + sum.from_data > 0 || ctx.rows.size > 0;
    const gate = loadGate(def, ctx, ctx.rows);
    const state = sum.needed > 0 && sum.done === sum.needed ? "done" : gate.ok ? "ready" : started ? "in_progress" : "not_started";
    cards.push({
      id: def.id, label: def.label, frd: def.frd, available: true, target_ok: def.targets.includes(p.target_type), steps: sum.needed, done: sum.done, open_questions: sum.open_questions,
      from_doc: sum.from_doc, from_data: sum.from_data, state, section,
    });
  }
  return { files: files_.map(fileView), modules: cards, sections, ai: !!deps.ai };
}

// ---- dropping files ---------------------------------------------------------------------------------------------------------------------


const choices = (): Intake["choices"] => MODULES.filter((m) => m.available).flatMap((m) => m.steps.filter((s) => s.kind === "object" || s.kind === "entity").map((s) => ({ module: m.id, step: s.id, label: s.label })));

async function keepAnswer(store: ModuleStore, projectId: string, module: string, a: Answer, existing: Map<string, Answer>, by: string | null): Promise<boolean> {
  const old = existing.get(`${module}:${a.key}`);
  if (!mayReplace(old, a)) return false;
  await store.saveAnswer(projectId, module, a, by);
  existing.set(`${module}:${a.key}`, a);
  return a.value !== null;
}

async function existingAnswers(store: ModuleStore, projectId: string): Promise<Map<string, Answer>> {
  const out = new Map<string, Answer>();
  for (const m of MODULES.filter((x) => x.available)) for (const a of await store.answers(projectId, m.id)) out.set(`${m.id}:${a.key}`, a);
  return out;
}

/** The old company code the files are put under: the first company that moves, else MAIN. */
async function companyOf(deps: ApiDeps, p: ProjectRow): Promise<string> {
  const c = (await deps.store.companies(p.id)).find((x) => x.mode !== "skip");
  return c?.old_code ?? "MAIN";
}

/** A file already in storage; `kept` says it stays there. */
type Staged = { path: string; kept: boolean };

async function keepBytes(deps: ApiDeps, projectId: string, name: string, bytes: Uint8Array, staged: Staged | null): Promise<string | null> {
  if (staged) {
    staged.kept = true;
    return staged.path;
  }
  if (!deps.staging) return null;
  try {
    return await deps.staging.put(projectId, name, bytes);
  } catch (e) {
    console.error("Migration: a requirements document could not be kept", e);
    return null;
  }
}

/** A confirmation given on other answers would override the new ones, so it is asked again. The same answers stay confirmed. */
async function askAgainIfChanged(store: ModuleStore, projectId: string, file: string, answers: readonly { module: string; key: string; value: string | null }[]): Promise<void> {
  if ((await store.pending(projectId)) !== null) return;
  const key = `c:confirm:build:${file}`;
  const old = (await store.decisions(projectId)).find((d) => d.module === "build" && d.key === key);
  if (!old) return;
  const mark = (list: readonly { module: string; key: string; value: string | null }[]): string => list.map((a) => `${a.module}.${a.key}=${a.value}`).sort().join(";");
  const confirmed = (old.detail?.effects ?? []).flatMap((e) => (e.do === "answer" ? [e] : []));
  if (mark(confirmed) !== mark(answers.filter((a) => a.value !== null))) await store.deleteAnswer(projectId, "build", key);
}

async function readRequirements(deps: ApiDeps, p: ProjectRow, store: ModuleStore, name: string, bytes: Uint8Array, existing: Map<string, Answer>, staged: Staged | null): Promise<Intake> {
  if (!deps.ai || !deps.readDocument) throw new ApiError(503, "AI is not available here, so the document cannot be read");
  if (bytes.length > MAX_DOC) throw new ApiError(413, "The document is larger than 25 MB");
  let doc: Awaited<ReturnType<NonNullable<ApiDeps["readDocument"]>>>;
  try {
    doc = await deps.readDocument(name, bytes);
  } catch (e) {
    throw new ApiError(422, text(e));
  }
  const raw = await deps.ai({
    system: READ_SYSTEM, prompt: readPrompt(MODULES, name, doc.kind === "text" ? doc.text : null), schema: READ_SCHEMA,
    documents: doc.kind === "pdf" ? [{ pdfBase64: doc.base64 }] : undefined,
  });
  await store.deleteAnswersOfFile(p.id, name);
  for (const k of [...existing.keys()]) if (existing.get(k)?.source.kind !== "user" && "file" in (existing.get(k)?.source ?? {}) && (existing.get(k)?.source as { file?: string }).file === name) existing.delete(k);
  const read = docAnswers(MODULES, raw, name, doc.kind === "text" ? doc.text : null);
  let taken = 0;
  for (const a of read.answers) if (await keepAnswer(store, p.id, a.module, { key: a.key, value: a.value, source: a.source }, existing, deps.userId)) taken += 1;
  const sections = sectionsOf(raw);
  const oldPath = (await store.files(p.id)).find((f) => f.name === name)?.summary.path ?? null;
  const path = await keepBytes(deps, p.id, name, bytes, staged);
  await askAgainIfChanged(store, p.id, name, read.answers);
  await store.saveFile(p.id, { name, kind: "requirements", size: bytes.length, module: null, step: null, row_count: 0, columns: [], summary: { pages: doc.kind === "pdf" ? doc.pages : null, sections, taken, refused: read.refused.length, questions: questionsPrint(MODULES), ...(path ? { path } : {}) } }, deps.userId);
  if (oldPath && oldPath !== path) await deps.staging?.remove(p.id, oldPath).catch(() => undefined);
  await deps.audit({ id: p.id, label: p.name, action: "update", note: `Modules: read ${name}, ${taken} answers taken, ${read.refused.length} refused for want of a quote` });
  return { name, kind: "requirements", placed: null, rows: 0, answers: taken, refused: read.refused.length, note: null, choices: [] };
}

const SAMPLE_LINES = 5;

/** A by-hand item's values: kept with the migration as the record of what was agreed, and shown beside its tick. Nothing is loaded from them. */
async function handValues(deps: ApiDeps, p: ProjectRow, store: ModuleStore, name: string, bytes: Uint8Array, parsed: { columns: string[]; rows: SourceRow[] }, module: string, stepId: string, item: string): Promise<Intake> {
  const step = isModuleId(module) ? MODULE_BY_ID[module].steps.find((s) => s.id === stepId) : undefined;
  const line = step?.kind === "manual" ? step.items.find((i) => i.id === item) : undefined;
  if (!step || !line) throw new ApiError(422, "That by-hand item does not exist");
  const sample = parsed.rows.slice(0, SAMPLE_LINES).map((r) => parsed.columns.map((c) => String(r[c] ?? "")).filter(Boolean).join(" · ").slice(0, 160));
  await store.saveFile(p.id, { name, kind: "data", size: bytes.length, module, step: step.id, row_count: parsed.rows.length, columns: parsed.columns, summary: { item: line.id, sample } }, deps.userId);
  await deps.audit({ id: p.id, label: p.name, action: "update", note: `Modules: ${name} kept for ${line.label.slice(0, 80)}` });
  return { name, kind: "data", placed: { module, step: step.id, label: line.label }, rows: parsed.rows.length, answers: 0, refused: 0, note: null, choices: [] };
}

/** An entity step takes the rows: they are stored, and columns named like a field of the entity are mapped at once. */
export async function putEntityRows(store: ModuleStore, projectId: string, module: string, step: Extract<StepDef, { kind: "entity" }>, name: string, parsed: { columns: string[]; rows: SourceRow[] }): Promise<void> {
  const old = await store.step(projectId, module, step.id);
  await store.putRows(projectId, module, step.id, { file_name: name, columns: parsed.columns, rows: parsed.rows });
  const kept = (old?.mapping ?? []).filter((r) => r.rule !== "as_is" || (r.source && parsed.columns.includes(r.source)));
  await store.saveStep(projectId, module, step.id, { mapping: mergeRules(exactMapping(fieldsOf(step, old?.model ?? null), parsed.columns), kept), proposal: null, extra: { ...(old?.extra ?? {}), posting: null, input: "file", input_set: false } });
}

async function readData(deps: ApiDeps, p: ProjectRow, store: ModuleStore, name: string, bytes: Uint8Array, place: string | null, existing: Map<string, Answer>): Promise<Intake> {
  let parsed: Awaited<ReturnType<typeof parseFile>>;
  try {
    parsed = await parseFile(bytes, name);
  } catch (e) {
    if (e instanceof FileError) return { name, kind: "data", placed: null, rows: 0, answers: 0, refused: 0, note: e.message, choices: [] };
    throw e;
  }
  let target: { module: string; step: string } | null = null;
  if (place) {
    const [m, s, item] = place.split(":");
    if (item) return handValues(deps, p, store, name, bytes, parsed, m, s, item);
    if (isModuleId(m) && MODULE_BY_ID[m].available && MODULE_BY_ID[m].steps.some((x) => x.id === s && (x.kind === "object" || x.kind === "entity"))) target = { module: m, step: s };
    else throw new ApiError(422, "That step does not take a file");
  } else {
    const { best } = placeData(MODULES, name, parsed.columns);
    if (best) target = { module: best.module, step: best.step };
  }
  if (!target) {
    await store.saveFile(p.id, { name, kind: "data", size: bytes.length, module: null, step: null, row_count: parsed.rows.length, columns: parsed.columns, summary: { note: "Not placed yet" } }, deps.userId);
    return { name, kind: "data", placed: null, rows: parsed.rows.length, answers: 0, refused: 0, note: "Choose the step this file belongs to.", choices: choices() };
  }
  const def = MODULE_BY_ID[target.module as keyof typeof MODULE_BY_ID];
  const step = stepOf(def, target.step);
  let note: string | null = null;
  if (step.kind === "object") {
    if (p.access !== "files") note = "Used as evidence only: this migration reads the old system directly.";
    else {
      await assertChangeable(deps.store, p);
      const row = (await deps.store.objects(p.id)).find((o) => o.object === step.object);
      if (!row?.included) await deps.store.saveObject(p.id, step.object, { included: true });
      const form = new FormData();
      form.set("file", new File([bytes as BlobPart], name));
      form.set("company", await companyOf(deps, p));
      await files.upload(deps, p.id, step.object, new Request("http://migration.local/upload", { method: "POST", body: form }));
    }
  } else if (step.kind === "entity") {
    // A gated list takes no rows before a person switched it on: the file is listed, its values are not kept.
    if (await mayRead(store, p.id, def, step)) await putEntityRows(store, p.id, def.id, step, name, parsed);
    else note = "Not kept: answer the question that switches this item on first.";
  }
  let taken = 0;
  for (const a of dataEvidence(def, step.id, name, parsed.columns, parsed.rows)) if (await keepAnswer(store, p.id, def.id, a, existing, deps.userId)) taken += 1;
  await store.saveFile(p.id, { name, kind: "data", size: bytes.length, module: def.id, step: step.id, row_count: parsed.rows.length, columns: parsed.columns, summary: { note } }, deps.userId);
  await deps.audit({ id: p.id, label: p.name, action: "update", note: `Modules: ${name} placed on ${def.label} / ${step.label}` });
  return { name, kind: "data", placed: { module: def.id, step: step.id, label: step.label }, rows: parsed.rows.length, answers: taken, refused: 0, note, choices: [] };
}

async function intakeOne(deps: ApiDeps, p: ProjectRow, store: ModuleStore, name: string, bytes: Uint8Array, place: string | null, existing: Map<string, Answer>, depth: number, staged: Staged | null = null): Promise<Intake[]> {
  const kind = kindOfName(name);
  const short = name.split(/[\\/]/).pop() ?? name;
  try {
    if (kind === "requirements") return [await readRequirements(deps, p, store, short, bytes, existing, staged)];
    if (kind === "data") return [await readData(deps, p, store, short, bytes, place, existing)];
    if (kind === "archive") {
      if (depth > 0) return [{ name: short, kind: "other", placed: null, rows: 0, answers: 0, refused: 0, note: "A zip inside a zip is not opened.", choices: [] }];
      const out: Intake[] = [];
      for (const e of unzip(bytes)) out.push(...(await intakeOne(deps, p, store, e.name, e.data, null, existing, depth + 1)));
      if (!out.length) out.push({ name: short, kind: "other", placed: null, rows: 0, answers: 0, refused: 0, note: "The zip holds no files.", choices: [] });
      return out;
    }
  } catch (e) {
    if (e instanceof ApiError && e.status !== 404) return [{ name: short, kind: "other", placed: null, rows: 0, answers: 0, refused: 0, note: e.message, choices: [] }];
    if (e instanceof ZipError) return [{ name: short, kind: "other", placed: null, rows: 0, answers: 0, refused: 0, note: e.message, choices: [] }];
    throw e;
  }
  return [{ name: short, kind: "other", placed: null, rows: 0, answers: 0, refused: 0, note: "Drop a PDF, Word, Excel or CSV file, or a zip of them.", choices: [] }];
}

export async function dropFiles(deps: ApiDeps, id: string, request: Request): Promise<{ results: Intake[] }> {
  const p = await projectOf(deps.store, id);
  const store = modulesOf(deps);
  if ((request.headers.get("content-type") ?? "").toLowerCase().indexOf("multipart/form-data") !== 0) throw new ApiError(415, "Send the files as a form upload");
  if (Number(request.headers.get("content-length") ?? 0) > MAX_DOC + 2_000_000) throw new ApiError(413, "The upload is too large (25 MB at most for each file)");
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    throw new ApiError(400, "The upload could not be read");
  }
  const items = form.getAll("file").filter((f): f is File => typeof f !== "string");
  if (!items.length) throw new ApiError(422, "Choose a file");
  if (items.length > 20) throw new ApiError(422, "At most 20 files at a time");
  const place = typeof form.get("place") === "string" ? str(form.get("place"), "Step", { max: 40 }) || null : null;
  const existing = await existingAnswers(store, p.id);
  const results: Intake[] = [];
  for (const f of items) {
    if (f.size > Math.max(MAX_DOC, MAX_FILE_BYTES)) { results.push({ name: f.name, kind: "other", placed: null, rows: 0, answers: 0, refused: 0, note: "The file is larger than 25 MB.", choices: [] }); continue; }
    results.push(...(await intakeOne(deps, p, store, f.name, new Uint8Array(await f.arrayBuffer()), items.length === 1 ? place : null, existing, 0)));
  }
  return { results };
}

// ---- large files: the browser sends them to storage, the server reads them back ----------------------------------------------------------

const stagingOf = (deps: ApiDeps): NonNullable<ApiDeps["staging"]> => {
  if (!deps.staging) throw new ApiError(503, "Large files cannot be sent here");
  return deps.staging;
};

/** One signed upload per file. Sizes are checked here, and again when the file is read. */
export async function prepareStaged(deps: ApiDeps, id: string, request: Request): Promise<{ bucket: string; targets: { path: string; token: string }[] }> {
  const p = await projectOf(deps.store, id);
  const staging = stagingOf(deps);
  const b = await readJson(request);
  const files_ = list(b.files, "Files", 20);
  if (!files_.length) throw new ApiError(422, "Choose a file");
  const names = files_.map((f) => {
    const o = f as { name?: unknown; size?: unknown };
    const size = Number(o.size);
    if (!Number.isFinite(size) || size <= 0) throw new ApiError(422, "A file is empty");
    if (size > MAX_DOC) throw new ApiError(413, "The file is larger than 25 MB");
    return str(o.name, "File name", { max: 200, required: true });
  });
  return { bucket: staging.bucket, targets: await staging.prepare(p.id, names) };
}

/** Reads one staged file as if it had been dropped. It is removed from storage unless it is kept as a requirements document. */
export async function readStaged(deps: ApiDeps, id: string, request: Request): Promise<{ results: Intake[] }> {
  const p = await projectOf(deps.store, id);
  const store = modulesOf(deps);
  const staging = stagingOf(deps);
  const b = await readJson(request);
  const path = str(b.path, "Path", { max: 300, required: true });
  const name = str(b.name, "File name", { max: 200, required: true });
  const place = b.place === undefined || b.place === null ? null : str(b.place, "Step", { max: 40 }) || null;
  let bytes: Uint8Array;
  try {
    bytes = await staging.fetch(p.id, path);
  } catch (e) {
    throw e instanceof ApiError ? e : new ApiError(404, text(e));
  }
  const staged: Staged = { path, kept: false };
  try {
    if (bytes.length > MAX_DOC) return { results: [{ name, kind: "other", placed: null, rows: 0, answers: 0, refused: 0, note: "The file is larger than 25 MB.", choices: [] }] };
    return { results: await intakeOne(deps, p, store, name, bytes, place, await existingAnswers(store, p.id), 0, staged) };
  } finally {
    if (!staged.kept) await staging.remove(p.id, path).catch(() => undefined);
  }
}

/** Reads a kept requirements document once more, against the questions as they are now. */
export async function rereadFile(deps: ApiDeps, id: string, fileId: string, request: Request): Promise<{ results: Intake[] }> {
  const p = await projectOf(deps.store, id);
  assertOpen(p);
  if (await runningRun(deps.store, p.id)) throw new ApiError(409, "A load is going. Stop it before reading again");
  const store = modulesOf(deps);
  const file = (await store.files(p.id)).find((f) => f.id === idParam(fileId, "File") && (f.kind === "requirements" || !!f.summary.link));
  if (!file) throw new ApiError(404, "File not found");
  if (file.summary.link) return collectAgain(deps, p, store, file, new URL(request.url).searchParams.get("confirm") === "1");
  const path = file.summary.path;
  if (!path) throw new ApiError(409, "This file was not kept. Drop it again.");
  let bytes: Uint8Array;
  try {
    bytes = await stagingOf(deps).fetch(p.id, path);
  } catch {
    throw new ApiError(404, "The stored file is gone. Drop it again.");
  }
  return { results: [await readRequirements(deps, p, store, file.name, bytes, await existingAnswers(store, p.id), { path, kept: false })] };
}

export async function deleteFile(deps: ApiDeps, id: string, fileId: string): Promise<{ ok: true }> {
  const p = await projectOf(deps.store, id);
  const store = modulesOf(deps);
  const gone = await store.deleteFile(p.id, idParam(fileId, "File"));
  if (!gone) throw new ApiError(404, "File not found");
  await store.deleteAnswersOfFile(p.id, gone.name);
  if (gone.summary.path) await deps.staging?.remove(p.id, gone.summary.path).catch(() => undefined);
  if (gone.module && gone.step && isModuleId(gone.module)) {
    const step = MODULE_BY_ID[gone.module].steps.find((s) => s.id === gone.step);
    const row = await store.step(p.id, gone.module, gone.step);
    if (step?.kind === "entity" && row?.file_name === gone.name) await store.clearStep(p.id, gone.module, gone.step);
  }
  await deps.audit({ id: p.id, label: p.name, action: "update", note: `Modules: removed ${gone.name}` });
  return { ok: true };
}

// ---- one module -------------------------------------------------------------------------------------------------------------------------

const stageOf = (s: StepDef, row: StepRow | undefined, status: StepView["status"]): number | null => {
  if (s.kind !== "entity" && s.kind !== "object") return null;
  if (status.state === "done") return 5;
  if (s.kind === "object") return status.label === "Needs a file" ? 1 : status.label === "Ready to approve" ? 4 : 3;
  if (!row?.file_name) return 1;
  if (!row.mapping.length) return 2;
  if (!row.checked) return 3;
  return row.checked.problems ? 3 : 4;
};

/** "What we set up": only what the cockpit loads, by D365 menu path; the rest is a line at the bottom with the list behind it. */
/** A company copy: shared in D365 stays in place; anything else is copied as it is unless a person said otherwise. */
export function moveOf(step: StepDef, ctx: Context & { rows: Map<string, StepRow> }): "shared" | "as_is" | "change" | "skip" {
  const x = ctx.rows.get(step.id)?.extra;
  if (isShared(x?.shared === undefined || x.shared === null ? null : { company: !x.shared }, step.kind === "entity" ? step.entity.shared : undefined)) return "shared";
  return x?.move ?? "as_is";
}

const moveOfId = (def: ModuleDef, id: string, ctx: Context & { rows: Map<string, StepRow> }) => {
  const s = def.steps.find((x) => x.id === id);
  return s ? moveOf(s, ctx) : null;
};

export function whatOf(def: ModuleDef, ctx: Context & { rows: Map<string, StepRow> }, copy = false): WhatView {
  const rows = coverageRows(def, ctx);
  const items: NotDoneItem[] = rows.filter((r) => r.shown !== "load" && r.shown !== "off").map((r) => ({
    id: r.item.id, label: r.item.label, path: r.item.path, kind: r.shown === "manual" ? "manual" : r.shown === "notUsed" ? "notUsed" : r.shown === "otherModule" ? "otherModule" : "other",
    note: r.note, ticked: r.ticked, step: r.item.state === "manual" || r.item.state === "assist" ? r.item.step : null, tick: r.item.state === "manual" || r.item.state === "assist" ? r.item.tick : null,
  }));
  return {
    groups: loadGroups(rows).map((g) => ({
      path: g.path,
      rows: g.rows.map((r) => ({ id: r.item.id, label: r.item.label, step: r.step?.id ?? "", kind: r.step?.kind ?? "entity", status: r.step?.status ?? { state: "off", label: "Not needed", blocked: null }, off: r.shown === "off", note: r.note, move: copy && r.step ? moveOfId(def, r.step.id, ctx) : null })),
    })),
    signoff: def.steps.filter((s) => s.kind === "reconcile").map((s) => ({ id: s.id, label: s.label, status: stepStatus(def, s, ctx) })),
    not_done: { ...notDoneHere(rows), items },
  };
}

export async function getModule(deps: ApiDeps, id: string, moduleText: string | undefined): Promise<ModuleView> {
  const { p, def, store } = await moduleOf(deps, id, moduleText);
  const ctx = await contextOf(deps, p, def, store);
  const questions: QuestionView[] = def.questions.map((q) => {
    const a = ctx.answers.get(q.key);
    return { key: q.key, label: q.label, sub: q.sub ?? null, group: q.group, options: q.options, value: a?.value ?? null, source: sourceChip(a), verified: a?.source.kind === "doc" ? a.source.verified : null };
  });
  const prereqs: PrereqView[] = def.prereqs.map((pr) => {
    const row = ctx.rows.get(`pre:${pr.id}`);
    const st = prereqStatus(pr, ctx, row);
    return { id: pr.id, label: pr.label, sub: pr.sub, section: pr.section ?? null, done: st.done, status: st.label, kind: pr.kind, object: pr.kind === "object" ? pr.object : null, done_by: row?.done_by ?? null, done_at: row?.done_at ?? null };
  });
  const steps: StepView[] = def.steps.map((s) => {
    const status = stepStatus(def, s, ctx);
    const row = ctx.rows.get(s.id);
    const o = s.kind === "object" ? ctx.objects.get(s.object) : undefined;
    return {
      id: s.id, label: s.label, group: s.group, kind: s.kind, section: s.section ?? null, status, stage: stageOf(s, row, status),
      object: s.kind === "object" ? s.object : null, entity: s.kind === "entity" ? s.entity.name : null,
      file: s.kind === "entity" ? row?.file_name ?? null : null, rows: s.kind === "entity" ? row?.row_count ?? 0 : o?.total ?? 0,
      ready: s.kind === "entity" ? (row?.checked ? row.checked.ready : null) : o ? o.ready + o.loaded : null,
    };
  });
  const target_ok = def.targets.includes(p.target_type);
  return {
    id: def.id, label: def.label, frd: def.frd, target_ok, target_note: target_ok ? null : `${def.label} is built for Finance & Operations. It is not available for Business Central yet.`,
    prereqs, questions, steps, what: whatOf(def, ctx, p.kind === "copy"), copy: p.kind === "copy" ? p.options.copy_targets ?? [] : null,
    problems: def.steps.reduce((t, s) => t + (s.kind === "entity" ? ctx.rows.get(s.id)?.checked?.problems ?? 0 : s.kind === "object" ? (ctx.objects.get(s.object)?.failed ?? 0) + (ctx.objects.get(s.object)?.waiting ?? 0) : 0), 0),
    summary: summarise(def, ctx, ctx.rows), gate: loadGate(def, ctx, ctx.rows), cutover: p.cutover, access: p.access,
  };
}

export async function putAnswer(deps: ApiDeps, id: string, moduleText: string | undefined, request: Request): Promise<ModuleView> {
  const { p, def, store } = await moduleOf(deps, id, moduleText);
  const b = await readJson(request);
  const key = str(b.key, "Question", { max: 40, required: true });
  const q = def.questions.find((x) => x.key === key);
  if (!q) throw new ApiError(404, "Question not found");
  if (b.value === null) await store.deleteAnswer(p.id, def.id, key);
  else await store.saveAnswer(p.id, def.id, { key, value: oneOf(b.value, q.label, q.options as [string, ...string[]]), source: { kind: "user" } }, deps.userId);
  await deps.audit({ id: p.id, label: p.name, action: "update", note: `${def.label}: answered "${q.label}"` });
  // An answer that switches a gated list off takes away what was read of it.
  for (const gone of await closeGates(store, p.id, [def])) await deps.audit({ id: p.id, label: p.name, action: "update", note: `${def.label}: deleted what was read of ${def.steps.find((s) => `${def.id}:${s.id}` === gone)?.label ?? gone}` });
  return getModule(deps, p.id, def.id);
}

export async function putPrereq(deps: ApiDeps, id: string, moduleText: string | undefined, prereq: string | undefined, request: Request): Promise<ModuleView> {
  const { p, def, store } = await moduleOf(deps, id, moduleText);
  const pr = def.prereqs.find((x) => x.id === prereq);
  if (!pr) throw new ApiError(404, "Not found");
  const b = await readJson(request);
  const done = b.done === true;
  await store.saveStep(p.id, def.id, `pre:${pr.id}`, { status: done ? "done" : "todo", done_by: done ? deps.userId : null, done_at: done ? deps.now().toISOString() : null });
  return getModule(deps, p.id, def.id);
}

export async function load(deps: ApiDeps, id: string, moduleText: string | undefined) {
  const { p, def, store } = await moduleOf(deps, id, moduleText);
  const ctx = await contextOf(deps, p, def, store);
  const gate = loadGate(def, ctx, ctx.rows);
  if (!gate.ok) throw new ApiError(422, gate.why ?? "Not ready to load");
  const { startRun } = await import("./actions");
  return startRun(deps, p.id);
}

// ---- links: a file the server collects ----------------------------------------------------------------------------------------------------

type Linked = Awaited<ReturnType<NonNullable<ApiDeps["readLink"]>>>;

async function collect(deps: ApiDeps, url: string): Promise<Linked> {
  if (!deps.readLink) throw new ApiError(503, "Links cannot be read here");
  try {
    return await deps.readLink(url);
  } catch (e) {
    throw new ApiError(422, text(e));
  }
}

/** The same parser and placing as a dropped file; then the rows it kept remember the address, sealed. */
async function takeIn(deps: ApiDeps, p: ProjectRow, store: ModuleStore, got: Linked, url: string, name: string, place: string | null): Promise<Intake[]> {
  const results = await intakeOne(deps, p, store, name, got.bytes, place, await existingAnswers(store, p.id), 0);
  const names = new Set(results.map((r) => r.name));
  for (const f of await store.files(p.id)) {
    if (!names.has(f.name)) continue;
    const { id: _id, created_at: _at, ...row } = f;
    await store.saveFile(p.id, { ...row, summary: { ...f.summary, link: deps.seal(url), host: got.host, store: got.store } }, deps.userId);
    if (!f.module || !f.step || f.summary.item) continue;
    const step = await store.step(p.id, f.module, f.step);
    if (step?.extra.input === "file") await store.saveStep(p.id, f.module, f.step, { extra: { ...step.extra, input: "link" } });
  }
  await deps.audit({ id: p.id, label: p.name, action: "update", note: `Read a link: ${got.host} / ${name.slice(0, 120)}` });
  return results;
}

export async function linkFile(deps: ApiDeps, id: string, request: Request): Promise<{ results: Intake[] }> {
  const p = await projectOf(deps.store, id);
  const store = modulesOf(deps);
  const b = await readJson(request);
  const url = str(b.url, "Link", { max: 2000, required: true });
  const place = b.place === undefined || b.place === null ? null : str(b.place, "Step", { max: 60 }) || null;
  const got = await collect(deps, url);
  return { results: await takeIn(deps, p, store, got, url, got.name, place) };
}

/** Read again. Rows are replaced only after the person has seen that their number or headings changed. */
async function collectAgain(deps: ApiDeps, p: ProjectRow, store: ModuleStore, file: FileRow, confirmed: boolean): Promise<{ results: Intake[] }> {
  const url = deps.unseal(file.summary.link as string);
  const got = await collect(deps, url);
  // An entry of a zip keeps its own name; anything else takes the name the file has now, unless the store renamed it.
  const zipped = kindOfName(got.name) === "archive" && kindOfName(file.name) !== "archive";
  const bytes = zipped ? unzip(got.bytes).find((e) => e.name === file.name || e.name.split(/[\\/]/).pop() === file.name)?.data : got.bytes;
  if (!bytes) throw new ApiError(409, "The zip no longer holds this file");
  if (file.kind === "data" && !confirmed && kindOfName(file.name) === "data") {
    const parsed = await parseFile(bytes, file.name).catch((e) => {
      throw new ApiError(422, text(e));
    });
    const added = parsed.columns.filter((c) => !file.columns.includes(c));
    const gone = file.columns.filter((c) => !parsed.columns.includes(c));
    if (parsed.rows.length !== file.row_count || added.length || gone.length) {
      const parts = [`rows ${file.row_count} → ${parsed.rows.length}`, ...(added.length ? [`new: ${added.slice(0, 5).join(", ")}`] : []), ...(gone.length ? [`missing: ${gone.slice(0, 5).join(", ")}`] : [])];
      return { results: [{ name: file.name, kind: "data", placed: null, rows: parsed.rows.length, answers: 0, refused: 0, note: `The file changed (${parts.join("; ")}). Press Replace to take it.`, choices: [], changed: true }] };
    }
  }
  const place = file.module && file.step ? `${file.module}:${file.step}${file.summary.item ? `:${file.summary.item}` : ""}` : null;
  return { results: await takeIn(deps, p, store, { ...got, bytes }, url, file.name, place) };
}

/** One tap switches which rows an item uses. The rows of the other input are kept. */
export async function setInput(deps: ApiDeps, id: string, module: string, stepId: string, request: Request): Promise<{ ok: true }> {
  const p = await projectOf(deps.store, id);
  assertOpen(p);
  if (await runningRun(deps.store, p.id)) throw new ApiError(409, "A load is going. Stop it before switching");
  const store = modulesOf(deps);
  const step = isModuleId(module) ? MODULE_BY_ID[module].steps.find((s) => s.id === stepId) : undefined;
  if (step?.kind !== "entity") throw new ApiError(404, "Step not found");
  const input = (await readJson(request)).input;
  if (input !== "system" && input !== "file" && input !== "link") throw new ApiError(422, "Input is not valid");
  const row = await store.step(p.id, module, stepId);
  if (input !== "system" && !row?.row_count) throw new ApiError(422, "Give a file or a link first");
  await store.saveStep(p.id, module, stepId, { extra: { ...(row?.extra ?? {}), input, input_set: true } });
  await deps.audit({ id: p.id, label: p.name, action: "update", note: `Modules: ${step.label} now uses ${input === "system" ? "the system" : `the ${input}`}` });
  return { ok: true };
}
