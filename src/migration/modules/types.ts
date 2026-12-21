import type { CheckRow } from "./build";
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
  /** The heading it sits under on the Set-up tab. */
  group: string;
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
  /** The Data management data entity (upper case, as a package manifest names it), only when it is VERIFIED against a live system. Then the cockpit can send the step itself; without it the step is a file for Data management. */
  target?: string;
  /** UNVERIFIED hint for a copy: the records are shared by every company in D365 (no dataAreaId). Reading the field list replaces the hint with what D365 says. */
  shared?: boolean;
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
  /** Where the step sits in the load order of its group: group "AR set-up" is pushed part by part (A1 payments setup ... A5 credit management). */
  part?: string;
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

/** What a module covers of D365, item by item: nothing is left out, an item we do not load says why. */
export type CoverageState =
  /** Loaded by this step. */
  | { state: "load"; step: string }
  /** Loaded by this step unless the question is answered "No". */
  | { state: "ifYes"; step: string; question: string }
  /** Set by hand in D365; a checklist tick of a manual step records it. */
  | { state: "manual"; step: string; tick: string }
  | { state: "notUsed"; reason: string }
  | { state: "otherModule"; module: string }
  /** The same records as another item of this list. */
  | { state: "sameAs"; item: string }
  /** Daily work, not set-up. */
  | { state: "dailyWork" };
export type CoverageItem = { id: string; label: string; /** D365 menu path, as text. */ path: string } & CoverageState;
export const COVERAGE_STATES = ["load", "ifYes", "manual", "notUsed", "otherModule", "sameAs", "dailyWork"] as const;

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
  /** Every D365 item of the module and what the cockpit does with it. Empty for a module that is not built. */
  coverage: CoverageItem[];
  /** Number sequences the module records need, as D365 names them. The prerequisite check looks for them in the company. */
  sequences: string[];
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
  /** A copy: what is done with this item and what changes per company. */
  copy?: CopyItem | null;
  /** The last push of this step to D365: the import job and how it ended. */
  push?: PushState | null;
  /** The pushes of a copy to more than one company, by new company code. */
  pushes?: Record<string, PushState>;
  /** The last prerequisite check of the project (module "build", step "check"). */
  check?: { at: string; rows: CheckRow[]; levels: Record<string, CheckRow[]> };
  ticks?: Record<string, Tick>;
  /** Overrides the entity name used to read the field list. */
  entity?: string;
  /** What reading the field list told: the OData collection (to read records back), and whether the entity is shared by every company (no dataAreaId). */
  set?: string | null;
  shared?: boolean | null;
  /** A company copy: what to do with this item. Absent = copy as it is. */
  move?: "as_is" | "change" | "skip";
  /** GL balance per currency, typed from the trial balance, for the sign-off. */
  gl?: Record<string, number>;
  accepted?: { reason: string; by: string | null; at: string; difference: number } | null;
  /** Customer posting profiles: the receivables account was proposed, and whether the user confirmed it. `why` is the AI's one line per group. */
  posting?: { mode: "one" | "group"; confirmed: boolean; why: Record<string, string>; missing: string[] } | null;
};

export type CopyChoice = "as_is" | "change" | "skip";
/** One item of a copy. `changes`: per new company code, field -> value that replaces the source value. */
export type CopyItem = { choice: CopyChoice; why: string; changes: Record<string, Record<string, string>> };
export type PushState = { ticket: string | null; company: string; at: string; state: "running" | "done" | "failed"; message: string | null };

export type StepState = "off" | "waits" | "todo" | "doing" | "done";
export type StepStatus = { state: StepState; label: string; blocked: string | null };
