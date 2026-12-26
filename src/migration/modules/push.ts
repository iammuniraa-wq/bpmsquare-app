import type { Context } from "./engine";
import { isOff, stepStatus } from "./engine";
import type { ModuleDef, PushState, StepDef, StepRow } from "./types";

// The push of a module: its Load items in the order D365 needs them, one next step at a time. Pure; the API does the sending.

export type PushGroup = "A" | "B" | "C" | "D";
export const PUSH_GROUPS: Record<PushGroup, string> = { A: "Set-up", B: "Masters", C: "Opening balances", D: "Sign-off" };
export type PushItemState = "waits" | "ready" | "running" | "done" | "failed";
/** run: the existing test run loads it; package: the cockpit sends a Data management package; download: a file for Data management, then "mark as imported"; signoff: the comparison. */
export type PushHow = "run" | "package" | "download" | "signoff";
export type PushItem = {
  step: string; label: string; group: PushGroup; part: string | null;
  state: PushItemState; how: PushHow;
  /** Why it cannot go yet. */
  why: string | null;
};

export const groupOf = (step: Pick<StepDef, "group">): PushGroup => (/master/i.test(step.group) ? "B" : /opening/i.test(step.group) ? "C" : /sign/i.test(step.group) ? "D" : "A");

/** Whether a step the cockpit can send itself: its data entity is verified and the new system takes packages. */
export type CanPackage = (step: Extract<StepDef, { kind: "entity" }>) => boolean;

/** The push of a step to one company: a copy keeps one per company, a plain migration the one that was made. */
export const pushOfRow = (row: StepRow | undefined, company: string | null): PushState | null => (company && row?.extra.pushes?.[company]) || (row?.extra.push && (!company || row.extra.push.company === company) ? row.extra.push : null);

export function pushItems(def: ModuleDef, ctx: Context, canPackage: CanPackage, company: string | null = null): PushItem[] {
  const out: PushItem[] = [];
  for (const s of def.steps) {
    if (s.kind === "questions" || s.kind === "manual") continue;
    if (isOff(def, s, ctx)) continue;
    const status = stepStatus(def, s, ctx);
    const row = ctx.steps.get(s.id);
    const approved = status.state === "done" || (s.kind === "object" && row?.status === "done");
    let state: PushItemState = approved || status.state === "todo" && s.kind === "reconcile" ? "ready" : "waits";
    let how: PushHow = s.kind === "object" ? "run" : s.kind === "reconcile" ? "signoff" : canPackage(s) ? "package" : "download";
    let why: string | null = null;

    if (s.kind === "object") {
      const o = ctx.objects.get(s.object);
      if (o && o.total > 0 && o.loaded >= o.total) state = "done";
      else if (o && o.failed > 0) { state = "failed"; why = `${o.failed} records were refused by D365`; }
    } else if (s.kind === "entity") {
      const p = pushOfRow(row, company);
      if (p?.state === "done") state = "done";
      else if (p?.state === "running") state = "running";
      else if (p?.state === "failed") { state = "failed"; why = p.message; }
    } else if (s.kind === "reconcile") {
      if (status.state === "done") state = "done";
      else if (status.state === "waits") state = "waits";
    }
    if (state === "waits") why = status.blocked ?? (status.label === "Approved" ? null : `${s.label}: ${status.label.toLowerCase()}`);
    out.push({ step: s.id, label: s.label, group: groupOf(s), part: s.part ?? null, state, how, why });
  }
  return out;
}

/** The item "Push next" works on: the first one that is not done. If it is not ready, it is what holds everything after it. */
export const nextPush = (items: readonly PushItem[]): PushItem | null => items.find((i) => i.state !== "done") ?? null;

export type PushLock = { prereq: string | null; level: string | null; questions: number; connected: boolean; busy: boolean };
/** The one reason the button is locked, in the order the user would fix them. */
export function pushLock(l: PushLock): string | null {
  if (!l.connected) return "Connect the new system first";
  if (l.questions) return `${l.questions} ${l.questions === 1 ? "question" : "questions"} to answer first`;
  if (l.prereq) return l.prereq;
  if (l.level) return l.level;
  if (l.busy) return "A push is still running";
  return null;
}
