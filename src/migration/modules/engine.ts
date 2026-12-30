import type { ObjectId, ObjectView } from "../contract";
import type { Answer, ModuleDef, PrereqDef, Question, StepDef, StepRow, StepStatus } from "./types";

// What a module's answers and files mean for its steps. Pure: the API builds a Context from the stores and the screens show what comes back.

export type Context = {
  answers: ReadonlyMap<string, Answer>;
  steps: ReadonlyMap<string, StepRow>;
  objects: ReadonlyMap<ObjectId, ObjectView>;
  /** The project's "balances as of" day. */
  cutover: string | null;
};

export const answerOf = (ctx: Pick<Context, "answers">, key: string): string | null => ctx.answers.get(key)?.value ?? null;
export const openQuestions = (def: ModuleDef, ctx: Pick<Context, "answers">): Question[] => def.questions.filter((q) => answerOf(ctx, q.key) === null);
/** The answers of a question that switch its items off. */
export const offWords = (def: Pick<ModuleDef, "questions">, key: string): readonly string[] => def.questions.find((q) => q.key === key)?.offWhen ?? ["No"];
export const answeredOff = (def: Pick<ModuleDef, "questions">, key: string, ctx: Pick<Context, "answers">): boolean => {
  const v = answerOf(ctx, key);
  return v !== null && offWords(def, key).includes(v);
};
/** A step the answers switched off ("Interest on overdue invoices? No" -> no interest codes). */
export const isOff = (def: Pick<ModuleDef, "questions">, step: StepDef, ctx: Pick<Context, "answers">): boolean => !!step.on && answeredOff(def, step.on, ctx);

/**
 * The questions a step waits for: those it names in `needs`, else only those that switch it (`on`) or fill its template (a prefill row that depends on
 * an answer, or `${key}` in a value). A step that none of them touches never waits.
 */
export function needsOf(step: StepDef): string[] {
  if (step.needs) return step.needs;
  const keys = new Set<string>();
  if (step.on) keys.add(step.on);
  if (step.kind === "entity") {
    for (const r of step.entity.rules ?? []) keys.add(r.question);
    for (const r of step.entity.prefill ?? []) {
      if (r.when) keys.add(r.when.key);
      for (const v of Object.values(r.values)) for (const m of v.matchAll(/\$\{(\w+)\}/g)) keys.add(m[1]);
    }
  }
  return [...keys];
}

/** Why a data step cannot be worked on yet, or null. */
export function waitsFor(def: ModuleDef, step: StepDef, ctx: Context): string | null {
  if (step.kind === "questions" || step.kind === "manual") return null;
  const first = needsOf(step).map((k) => def.questions.find((q) => q.key === k)).find((q) => q && answerOf(ctx, q.key) === null);
  if (first) return `Answer "${first.label}" first`;
  if (step.kind === "reconcile") return null;
  if ("cutover" in step && step.cutover && !ctx.cutover) return "Set the balances-as-of day first";
  return null;
}

const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

function objectStatus(step: Extract<StepDef, { kind: "object" }>, row: StepRow | undefined, ctx: Context): StepStatus {
  const o = ctx.objects.get(step.object);
  if (!o || !o.included || o.total === 0) return { state: "todo", label: "Needs a file", blocked: null };
  const fine = o.ready + o.loaded;
  const moving = o.total - (o.skipped ?? 0);
  const clean = o.waiting === 0 && o.failed === 0 && fine >= moving;
  const left = o.skipped ? ` · ${o.skipped} left out` : "";
  if (row?.status === "done") return clean ? { state: "done", label: "Approved", blocked: null } : { state: "doing", label: "Changed since approval", blocked: null };
  if (!clean) return { state: "doing", label: `${fine} of ${moving} ready${left}`, blocked: null };
  return { state: "todo", label: "Ready to approve", blocked: null };
}

function entityStatus(row: StepRow | undefined): StepStatus {
  if (!row || !row.file_name) return { state: "todo", label: "Needs a file", blocked: null };
  if (row.status === "done") return { state: "done", label: "Approved", blocked: null };
  if (!row.mapping.length) return { state: "doing", label: "Map the columns", blocked: null };
  if (!row.checked) return { state: "doing", label: "Check it", blocked: null };
  if (row.checked.problems > 0) return { state: "doing", label: `${row.checked.ready} of ${row.checked.ready + row.checked.problems} ready`, blocked: null };
  return { state: "todo", label: "Ready to approve", blocked: null };
}

export const ticksDone = (step: Extract<StepDef, { kind: "manual" }>, row: StepRow | undefined): number => step.items.filter((i) => row?.extra.ticks?.[i.id]).length;

export function stepStatus(def: ModuleDef, step: StepDef, ctx: Context): StepStatus {
  const row = ctx.steps.get(step.id);
  if (step.kind === "questions") {
    const open = openQuestions(def, ctx).length;
    return open ? { state: "doing", label: `${open} to answer`, blocked: null } : { state: "done", label: "Answered", blocked: null };
  }
  if (isOff(def, step, ctx)) return { state: "off", label: "Not needed", blocked: null };
  if (step.kind === "manual") {
    const done = ticksDone(step, row);
    return done === step.items.length ? { state: "done", label: "Done in D365", blocked: null } : { state: "todo", label: done ? `${done} of ${step.items.length} done` : "Set up in D365", blocked: null };
  }
  const why = waitsFor(def, step, ctx);
  if (step.kind === "reconcile") {
    if (row?.status === "done") return { state: "done", label: "Signed off", blocked: null };
    const loads = def.steps.filter((s) => s.kind === "object" && s.cutover).every((s) => stepStatus(def, s, ctx).state === "done" || stepStatus(def, s, ctx).state === "off");
    return loads ? { state: "todo", label: "Ready to compare", blocked: null } : { state: "waits", label: "Waits for loads", blocked: why };
  }
  if (why) return { state: "waits", label: why.startsWith("Answer") ? "Waits for questions" : "Waits for the day", blocked: why };
  return step.kind === "object" ? objectStatus(step, row, ctx) : entityStatus(row);
}

export type PrereqStatus = { done: boolean; label: string };
export function prereqStatus(p: PrereqDef, ctx: Context, row: StepRow | undefined): PrereqStatus {
  if (p.kind === "confirm") return row?.status === "done" ? { done: true, label: "Done in the GL module" } : { done: false, label: "Confirm it is done" };
  const o = ctx.objects.get(p.object);
  if (!o || !o.included || o.total === 0) return row?.status === "done" ? { done: true, label: "Done in the GL module" } : { done: false, label: "Not loaded here" };
  const fine = o.ready + o.loaded;
  const moving = o.total - (o.skipped ?? 0);
  if (o.waiting > 0 || o.failed > 0 || fine < moving) return { done: false, label: `${fine} of ${moving} ready` };
  return { done: true, label: `${count(moving, "record")} ready` };
}

export type ModuleSummary = { needed: number; done: number; open_questions: number; from_doc: number; from_data: number; prereqs_open: number };
export function summarise(def: ModuleDef, ctx: Context, prereqRows: ReadonlyMap<string, StepRow>): ModuleSummary {
  const live = def.steps.filter((s) => !isOff(def, s, ctx));
  const answers = [...ctx.answers.values()].filter((a) => a.value !== null);
  return {
    needed: live.length,
    done: live.filter((s) => stepStatus(def, s, ctx).state === "done").length,
    open_questions: openQuestions(def, ctx).length,
    from_doc: answers.filter((a) => a.source.kind === "doc").length,
    from_data: answers.filter((a) => a.source.kind === "data").length,
    prereqs_open: def.prereqs.filter((p) => !prereqStatus(p, ctx, prereqRows.get(`pre:${p.id}`)).done).length,
  };
}

/** The module only orders and gates the load; the existing test run does it. */
export function loadGate(def: ModuleDef, ctx: Context, prereqRows: ReadonlyMap<string, StepRow>): { ok: boolean; why: string | null } {
  const open = openQuestions(def, ctx).length;
  if (open) return { ok: false, why: `${count(open, "question")} to answer` };
  const pre = def.prereqs.filter((p) => !prereqStatus(p, ctx, prereqRows.get(`pre:${p.id}`)).done);
  if (pre.length) return { ok: false, why: `Before ${def.label}: ${pre.map((p) => p.label).join(", ")}` };
  const todo = def.steps.filter((s) => s.kind === "object" && !isOff(def, s, ctx) && stepStatus(def, s, ctx).state !== "done");
  if (todo.length) return { ok: false, why: `Approve first: ${todo.map((s) => s.label).join(", ")}` };
  return { ok: true, why: null };
}

/** The objects of the module that load through the existing run. */
export const objectSteps = (def: ModuleDef, ctx: Pick<Context, "answers">): { step: StepDef & { kind: "object" }; object: ObjectId }[] =>
  def.steps.flatMap((s) => (s.kind === "object" && !isOff(def, s, ctx) ? [{ step: s, object: s.object }] : []));

/** The text of a prefilled template row: `${key}` becomes the answer to that question. */
export function prefillRows(step: Extract<StepDef, { kind: "entity" }>, ctx: Pick<Context, "answers">): Record<string, string>[] {
  const rows = step.entity.prefill ?? [];
  return rows
    .filter((r) => !r.when || answerOf(ctx, r.when.key) === r.when.is)
    .map((r) => Object.fromEntries(Object.entries(r.values).map(([k, v]) => [k, v.replace(/\$\{(\w+)\}/g, (_, key: string) => answerOf(ctx, key) ?? "")])));
}
