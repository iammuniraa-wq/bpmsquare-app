import type { StepDef } from "./types";

// How an item is written: a rule, not a field (section 4.3 of docs/design/migration-2050.md). Pure.

export type How = "odata" | "package" | "run" | "checked" | "hand" | "signoff";

export type HowFacts = {
  /** The reading job tried the list: true = it answered, false = no such list or no right, null = not tried yet. */
  listFound: boolean | null;
  /** Records planned for the company. */
  planned: number;
  /** The proof of a first write (extra.proof.writable); null = not tried. */
  writable: boolean | null;
};

export const ODATA_MAX = 500;
export const PACKAGE_ONLY_ABOVE = 5000;

export function howOf(step: StepDef, facts: HowFacts): How {
  if (step.kind === "object") return "run";
  if (step.kind === "reconcile") return "signoff";
  if (step.kind === "manual" || step.kind === "questions") return "hand";
  const e = step.entity;
  if (e.journal) return "hand";
  if (e.held) return "checked";
  const hasList = facts.listFound === true || (!!e.set && facts.listFound !== false);
  if (!hasList) return "hand";
  if (e.write === "never" || facts.writable === false) return "checked";
  if (facts.planned <= ODATA_MAX) return "odata";
  if (e.target) return "package";
  return facts.planned > PACKAGE_ONLY_ABOVE ? "hand" : "odata";
}

/** Seconds a paced run of `n` records takes at the project's rate (60 a minute, one record is one request). */
export const pacedSeconds = (n: number, perMinute = 60): number => Math.ceil((n * 60) / perMinute);
