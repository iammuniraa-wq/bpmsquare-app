import { answeredOff, isOff, stepStatus, type Context } from "./engine";
import type { CoverageItem, ModuleDef, StepDef } from "./types";
import type { StepStatus } from "./types";

// What a module covers of D365, item by item. Pure: the screens read it, nothing here writes.

export type CoverageShown = "load" | "off" | "manual" | "notUsed" | "otherModule" | "sameAs" | "dailyWork";
export type CoverageRow = {
  item: CoverageItem;
  /** What the screen says about it: an "ifYes" item whose question is answered No is "off". */
  shown: CoverageShown;
  /** The step that loads it (or holds its checklist), when there is one. */
  step: { id: string; label: string; kind: StepDef["kind"]; status: StepStatus } | null;
  /** Manual: the checklist tick is made. */
  ticked: boolean | null;
  /** Why it is not loaded here, in words, for the "Not done here" list. */
  note: string | null;
};

const stepOf = (def: ModuleDef, id: string): StepDef | undefined => def.steps.find((s) => s.id === id);

export function coverageRows(def: ModuleDef, ctx: Context): CoverageRow[] {
  return def.coverage.map((item): CoverageRow => {
    if (item.state === "load" || item.state === "ifYes") {
      const step = stepOf(def, item.step);
      const off = item.state === "ifYes" && answeredOff(def, item.question, ctx);
      return {
        item, shown: off ? "off" : "load",
        step: step ? { id: step.id, label: step.label, kind: step.kind, status: stepStatus(def, step, ctx) } : null,
        ticked: null, note: off ? "Switched off by your answer" : null,
      };
    }
    if (item.state === "manual" || item.state === "assist") {
      const step = stepOf(def, item.step);
      const ticked = step?.kind === "manual" ? !!ctx.steps.get(step.id)?.extra.ticks?.[item.tick] : false;
      return { item, shown: "manual", step: step ? { id: step.id, label: step.label, kind: step.kind, status: stepStatus(def, step, ctx) } : null, ticked, note: ticked ? "Done in D365" : "Set by hand in D365" };
    }
    if (item.state === "notUsed") return { item, shown: "notUsed", step: null, ticked: null, note: item.reason };
    if (item.state === "otherModule") return { item, shown: "otherModule", step: null, ticked: null, note: `Part of ${item.module}` };
    if (item.state === "sameAs") return { item, shown: "sameAs", step: null, ticked: null, note: `Same records as ${def.coverage.find((c) => c.id === item.item)?.label ?? item.item}` };
    return { item, shown: "dailyWork", step: null, ticked: null, note: "Daily work, not set-up" };
  });
}

/** The items the cockpit loads (or would, if the answer were yes), grouped by their D365 menu path in the order the list gives them. */
export function loadGroups(rows: readonly CoverageRow[]): { path: string; rows: CoverageRow[] }[] {
  const out = new Map<string, CoverageRow[]>();
  for (const r of rows) {
    if (r.shown !== "load" && r.shown !== "off") continue;
    out.set(r.item.path, [...(out.get(r.item.path) ?? []), r]);
  }
  return [...out].map(([path, list]) => ({ path, rows: list }));
}

export type NotDone = { manual: number; notUsed: number; otherModule: number; other: number; total: number };
export function notDoneHere(rows: readonly CoverageRow[]): NotDone {
  const n = (f: (r: CoverageRow) => boolean): number => rows.filter(f).length;
  const manual = n((r) => r.shown === "manual"), notUsed = n((r) => r.shown === "notUsed"), otherModule = n((r) => r.shown === "otherModule");
  const other = n((r) => r.shown === "sameAs" || r.shown === "dailyWork");
  return { manual, notUsed, otherModule, other, total: manual + notUsed + otherModule + other };
}

/** Every step that loads data is reachable from some coverage item, and every item points at something real. Returned as problems; empty = no gap. */
export function coverageProblems(def: ModuleDef): string[] {
  const out: string[] = [];
  const ids = new Set(def.coverage.map((c) => c.id));
  if (ids.size !== def.coverage.length) out.push("coverage ids are not unique");
  const keys = new Set(def.questions.map((q) => q.key));
  const seen = new Set<string>();
  for (const c of def.coverage) {
    if (c.state === "load" || c.state === "ifYes") {
      const s = stepOf(def, c.step);
      if (!s) out.push(`${c.id}: step ${c.step} does not exist`);
      else {
        seen.add(s.id);
        if (c.state === "ifYes") {
          if (!keys.has(c.question)) out.push(`${c.id}: question ${c.question} does not exist`);
          if (s.on !== c.question && !(s.on === undefined && c.question === "aging")) out.push(`${c.id}: step ${s.id} is switched by ${s.on ?? "nothing"}, not by ${c.question}`);
        } else if (s.on) out.push(`${c.id}: step ${s.id} is switched by ${s.on} but the item says load`);
      }
    }
    if (c.state === "manual" || c.state === "assist") {
      const s = stepOf(def, c.step);
      if (!s || s.kind !== "manual") out.push(`${c.id}: ${c.step} is not a checklist`);
      else if (!s.items.some((i) => i.id === c.tick)) out.push(`${c.id}: no tick ${c.tick} on ${c.step}`);
      else {
        if (!!s.items.find((i) => i.id === c.tick)?.assist !== (c.state === "assist")) out.push(`${c.id}: the list says ${c.state}, the item says otherwise`);
        seen.add(s.id);
      }
    }
    if (c.state === "sameAs" && !ids.has(c.item)) out.push(`${c.id}: same as ${c.item}, which is not in the list`);
    if (c.state === "notUsed" && !c.reason.trim()) out.push(`${c.id}: not used without a reason`);
  }
  for (const s of def.steps) if (s.kind !== "questions" && s.kind !== "reconcile" && !seen.has(s.id)) out.push(`step ${s.id} is covered by no item`);
  return out;
}

export const isLoadStep = (s: StepDef): boolean => s.kind === "object" || s.kind === "entity";
export { isOff };
