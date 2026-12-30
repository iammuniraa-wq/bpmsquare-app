import { effectsOf } from "./cards";
import type { ModuleStore, StoredDecision } from "./store";
import { toDecision } from "./buildInput";
import type { Answer, ModuleDef, StepDef } from "./types";

// An item that is read only once a person switched it on (`readWhenOn`, the vendors' bank accounts). The answer counts only as a person gave it: on the
// module's own screen, or on a card of the building. A document or the source company never opens it.

/** A module's answers as a person gave them, by question key. A card answered later wins over the module screen. */
export function personAnswers(module: string, answers: readonly Answer[], decisions: readonly StoredDecision[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const a of answers) if (a.value !== null && a.source.kind === "user") out.set(a.key, a.value);
  for (const e of effectsOf(decisions.map(toDecision).filter((d) => !d.card.startsWith("confirm:")))) if (e.do === "answer" && e.module === module) out.set(e.key, e.value);
  return out;
}

/** The step's `on` question, and every question it is asked under, is answered with a value that switches it on. */
export function switchedOn(def: Pick<ModuleDef, "questions">, step: Pick<StepDef, "on">, answers: ReadonlyMap<string, string>): boolean {
  const seen = new Set<string>();
  for (let key = step.on; key && !seen.has(key); ) {
    seen.add(key);
    const q = def.questions.find((x) => x.key === key);
    const v = answers.get(key);
    if (v === undefined || (q?.offWhen ?? ["No"]).includes(v)) return false;
    if (q?.when && answers.get(q.when.key) !== q.when.is) return false;
    key = q?.when?.key;
  }
  return true;
}

export const gated = (step: StepDef): boolean => step.kind === "entity" && !!step.entity.readWhenOn && !!step.on;

/** Whether D365 may be read for this step now. Always true for a step that is not gated. */
export async function mayRead(store: ModuleStore, projectId: string, def: ModuleDef, step: StepDef): Promise<boolean> {
  if (!gated(step)) return true;
  const [answers, decisions] = await Promise.all([store.answers(projectId, def.id), store.pending(projectId).then((p) => (p === null ? store.decisions(projectId) : []))]);
  return switchedOn(def, step, personAnswers(def.id, answers, decisions));
}

/** Deletes what was read of every gated list that is switched off now, and says which ones held something. */
export async function closeGates(store: ModuleStore, projectId: string, defs: readonly ModuleDef[]): Promise<string[]> {
  if ((await store.pending(projectId)) !== null) return [];
  const held = await store.evidences(projectId);
  const closed: string[] = [];
  for (const def of defs.filter((d) => d.available)) {
    for (const s of def.steps.filter(gated)) {
      const e = held[`${def.id}:${s.id}`];
      if (!e || (e.source === null && e.source_count === null && !Object.keys(e.there).length)) continue;
      if (await mayRead(store, projectId, def, s)) continue;
      await store.clearEvidence(projectId, def.id, s.id);
      closed.push(`${def.id}:${s.id}`);
    }
  }
  return closed;
}
