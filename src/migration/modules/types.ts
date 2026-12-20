import type { FieldRule, FieldType, ObjectId, Proposal, ModelField } from "../contract";

// A module is DATA: one definition file the engine reads (defs/). Nothing in the engine, the API or the screens branches on a module's id.
// Adding AP is a new file in defs/ and a line in defs/index.ts.

export const MODULE_IDS = ["gl", "ar", "ap", "fa", "cash", "budget"] as const;
export type ModuleId = (typeof MODULE_IDS)[number];

/** Where an answer on a screen came from. "doc" always carries a section and a quote; "data" a file and a column; "user" is a person's choice. */
export type AnswerSource =
  | { kind: "doc"; file: string; section: string; page: number | null; quote: string; /** The quote was found in the text we hold. A PDF is read by the AI itself, so its quote cannot be checked here and stays false. */ verified: boolean }
  | { kind: "data"; file: string; column: string; note: string }
  | { kind: "user" };

/** The data of a file can answer a question (distinct: one value or several; filled: some rows have a value or none). */
export type DataRule = {
  step: string;
  /** Headings as the client may write them; compared through norm(). */
  headings: string[];
  kind: "distinct" | "filled";
  answer: { many?: string; one?: string; some?: string; none?: string };
  noun: string;
};

export type Question = {
  key: string;
  label: string;
  sub?: string;
  options: string[];
  /** Tells the AI what to look for in the requirements document. */
  find: string;
  data?: DataRule[];
};

export type EntityField = { name: string; label: string; type: FieldType; required?: boolean; key?: boolean; max?: number };
/** Rows the template starts with. A row with `when` appears only when that answer is given; `${key}` in a value is the answer to that question. */
export type PrefillRow = { when?: { key: string; is: string }; values: Record<string, string> };
export type EntityDef = {
  /** As Data management shows it. */
  name: string;
  /** The name of the public entity, when known; the field list of the whole entity is read from D365 with it. */
  public?: string;
  /** The fields we know without asking D365. The full list replaces them once read. */
  fields: EntityField[];
  prefill?: PrefillRow[];
};

/** Which uploaded files belong to a step: a part of the file name, or headings that only this step's file has. Score: name 3, each heading 1 (at most 6), 3 needed. */
export type Signals = { names: string[]; headings: string[] };

export type ManualItem = { id: string; label: string; detail: string; /** Menu path in D365, shown as text; a link is built only when the system address is known. */ d365: string };

type Common = {
  id: string;
  label: string;
  group: string;
  /** Section of a typical requirements document, for the citation hint. */
  section?: string;
  /** The step is not needed when this question is answered "No". */
  on?: string;
  /** Questions that must be answered first. Without a list a step waits only for the questions that switch it or fill its template (engine.needsOf). */
  needs?: string[];
  /** The step reads balances as of a day: the project's day must be set. */
  cutover?: boolean;
  signals?: Signals;
};
export type StepDef = Common & (
  | { kind: "questions" }
  | { kind: "object"; object: ObjectId }
  | { kind: "entity"; entity: EntityDef; propose?: "posting_profiles" }
  | { kind: "manual"; items: ManualItem[] }
  | { kind: "reconcile" }
);
export type StepKind = StepDef["kind"];

export type PrereqDef =
  | { id: string; label: string; sub: string; section?: string; kind: "object"; object: ObjectId }
  | { id: string; label: string; sub: string; section?: string; kind: "confirm" };

export type ModuleDef = {
  id: ModuleId;
  label: string;
  /** Section number in the client's requirements document, as the FRD template numbers them. A hint only. */
  frd: string;
  /** Words that name this module in a requirements document. */
  find: string;
  /** false: listed, not built yet. */
  available: boolean;
  /** F&O only? A module that has no Business Central form says so, and the screen refuses it. */
  targets: ("fo" | "bc")[];
  prereqs: PrereqDef[];
  questions: Question[];
  steps: StepDef[];
};

// ---- state ------------------------------------------------------------------------------------------------------------------------------

export type Answer = { key: string; value: string | null; source: AnswerSource };
export type StepRow = {
  step: string; status: "todo" | "done";
  file_name: string | null; columns: string[]; row_count: number;
  mapping: FieldRule[]; proposal: Proposal | null; model: ModelField[] | null;
  checked: { ready: number; problems: number; at: string; sample: string[] } | null;
  extra: StepExtra;
  done_by: string | null; done_at: string | null;
};
export type Tick = { by: string | null; at: string };
export type StepExtra = {
  ticks?: Record<string, Tick>;
  /** Overrides the entity name used to read the field list. */
  entity?: string;
  /** GL balance per currency, typed from the trial balance, for the sign-off. */
  gl?: Record<string, number>;
  accepted?: { reason: string; by: string | null; at: string; difference: number } | null;
  /** Customer posting profiles: the receivables account was proposed, and whether the user confirmed it. `why` is the AI's one line per group. */
  posting?: { mode: "one" | "group"; confirmed: boolean; why: Record<string, string>; missing: string[] } | null;
};

export type StepState = "off" | "waits" | "todo" | "doing" | "done";
export type StepStatus = { state: StepState; label: string; blocked: string | null };
