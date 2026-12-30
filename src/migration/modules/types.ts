import type { CheckRow } from "./build";
import type { FieldRule, FieldType, ObjectId, Proposal, ModelField } from "../contract";
import type { FloorId } from "./floors";

// A module is DATA: one definition file the engine reads (defs/). Nothing in the engine, the API or the screens branches on a module's id.
// Adding AP is a new file in defs/ and a line in defs/index.ts.

export const MODULE_IDS = ["gl", "ar", "ap", "fa", "cash", "pma", "budget", "inv", "hr", "wf"] as const;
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
  /** gap (default): asked only when no source answers. always: a decision, asked even when the source answers, with it as the recommendation. */
  ask?: "gap" | "always";
  /** The card title when it differs from `label`, and one line per option (shown under the option). */
  title?: string;
  subs?: Record<string, string>;
  /** Asked only when another answer has this value. */
  when?: { key: string; is: string };
  /** Asked once for each target company whose record of this item ("module:step") has an empty required field. The answer is stored as `key@company`. */
  per?: { emptyRequired: string };
  /** Asked only when there are two or more target companies. */
  manyTargets?: boolean;
  /** Answers that switch the items of this question off. Default: "No". */
  offWhen?: string[];
  /** How the source company answers it, from the rows of an item. Deterministic. */
  infer?: Infer;
  /** The answer of a fresh set-up when the document says nothing (still shown as the recommendation, never taken silently). */
  standard?: string;
  /** The id of the explanation in ui/tips.ts shown behind the card's "i". */
  tip?: string;
};

export type Infer =
  | { item: string; kind: "any"; yes: string; no: string }
  | { item: string; kind: "distinct"; field: string; one: string; many: string }
  | { item: string; kind: "filled"; field: string; some: string; none: string };

/** Where a value comes from. `standard` is a default written in the definition. */
export type SourceKind = "d365" | "doc" | "file" | "standard" | "user";

/** D365 keeps the item once for every company (shared), per company with dataAreaId (co), or per company through its own field. */
export type Scope = "co" | "shared" | { companyField: string };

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
  /** Other names the entity may have. The reading job tries them in order when D365 does not know the one before. */
  alt?: string[];
  /** The OData list (the part after /data/). Only when read from a live system. */
  set?: string;
  /** Key fields as D365 gives them, in order. Only when read from a live system. */
  keys?: string[];
  scope?: Scope;
  /** list: many records. one: a single record per company; it is updated, never inserted. */
  shape?: "list" | "one";
  /** The day the names above were read from a live system. Absent = UNVERIFIED. */
  verified?: string;
  /** A second list that must be written after the first (header, then lines). */
  lines?: Pick<EntityDef, "name" | "public" | "set" | "keys" | "scope" | "verified" | "fields">;
  /** Fields whose value names the company or something of the company (a number sequence code). They are never copied as they are. */
  perCompany?: string[];
  /** A per-company field the new company may leave empty, with the values other fields take then (no number sequence: no automatic numbers). */
  mayBeEmpty?: Record<string, Record<string, string>>;
  /** Fields whose value is a main account. With an account map in the project they take the new account; `group` is the field that picks a
   *  group's own line of the map (the asset group of a posting line). */
  accounts?: { fields: string[]; group?: string };
  /** Fields never copied, as patterns of their names: D365 starts them at its own default (the money on an asset that is brought without values). */
  notCopied?: string[];
  /** Kept in the cockpit only: never read from D365 and never written. Its rows come from a file placed on it (the account map). */
  held?: true;
  /** A field whose value must exist in another item ("module:step") before D365 takes the record. `match` is the field of that item that holds the value. */
  refs?: { field: string; item: string; match?: string }[];
  /** The records belong to a record of another item (the bank account of a customer). When that item is divided or records of it are left out, these go only where their record goes. */
  follows?: { field: string; item: string };
  /** D365 makes the records itself; the cockpit only changes them and never inserts one. */
  updateOnly?: true;
  /** Records a person may leave out: those whose `field` says they are finished. `values` are the usual words for that. */
  leaveOut?: { field: string; values: string[] };
  /** What changes while one answer of the module holds (a field left out while the client holds a decision, only the records another item names). */
  rules?: EntityRule[];
  /** Fields shown only as their last four characters, as patterns of their names: on screens, cards and in the API. The real values stay in the plan. */
  masked?: string[];
  /** Not read from D365 until its `on` question is answered with a value that switches it on. Switched off again, what was read is deleted. */
  readWhenOn?: true;
  /** D365 gives the record a number from a number sequence. Before the first write of such an item to a company, the company the connection works in is
   *  shown and confirmed (modules/context.ts). `sequence` is the data type D365 names the sequence by; `label` is how a person calls it. */
  numbered?: { sequence: string; label: string };
  /** A date field that ends the record (an employment's end date). Only source rows still open on the day of the reading are kept: the field is empty, today
   *  or later, or D365's never-ending date (2154, 9999). */
  openOnly?: string;
  /** never: D365 holds the list but the cockpit does not write it (it needs an activation or a wizard). It is checked by reading. */
  write?: "never";
  /** The records of one company are divided between several new companies: the building asks how (the split card). */
  splits?: true;
  /** Journal lines: no natural key, so a second send would post twice. Never sent record by record. */
  journal?: true;
  /** The records are about people (section 7 of bpmsquarecore.md): only the fields written here are read and kept, D365's words about a refused
   *  record are kept as their kind only, and nothing of them goes to the AI. */
  personal?: true;
  /** The fields we know without asking D365. The full list replaces them once read. */
  fields: EntityField[];
  prefill?: PrefillRow[];
};

/** Applies while the module's answer to `question` is one of `is`, and while it is still open when `unanswered`. `notCopied`: more fields left out.
 *  `onlyNamedBy`: only the records whose key a field of another item names, in the plan of the same company. `hand`: the item is set by hand. */
export type EntityRule = { question: string; is: string[]; unanswered?: true; notCopied?: string[]; onlyNamedBy?: { item: string; field: string }[]; hand?: true };

/** Which uploaded files belong to a step: a part of the file name, or headings that only this step's file has. Score: name 3, each heading 1 (at most 6), 3 needed. */
export type Signals = { names: string[]; headings: string[] };

/** What the cockpit gives for a by-hand item: the values, the page and the check (section 5 of docs/design/migration-no-gaps.md). */
export type Assist = {
  /** The list that shows the values, read on the source company and on each new one. `verified: false`: a name not read from a live system, so the check only informs. */
  read?: { set: string; scope?: Scope; fields?: string[]; verified?: false };
  /** rows: every new company has at least one; zero: the SOURCE list is empty; match: every source row has a target row with the same `on` fields (of rows that fill `filled`);
   *  refs: every record of another item ("module:step") has a row whose `field` names it. */
  check?: { kind: "rows" | "zero" } | { kind: "match"; on: string[]; filled?: string } | { kind: "refs"; item: string; field: string };
  /** The D365 menu item of the page, only when it was seen to open. */
  open?: string;
  /** Does not hold up sign-off. */
  later?: true;
  /** Why no program does it: the id of an explanation in ui/tips.ts. */
  why?: string;
};

export type ManualItem = { assist?: Assist; id: string; label: string; detail: string; /** Menu path in D365, shown as text; a link is built only when the system address is known. */ d365: string; /** The name of the menu item, when it is known. Only then does the hand list get a link (UNVERIFIED for every item until read from a system). */ menuItem?: string; /** Needed only when this question is not answered "No". */ on?: string };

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
  /** The floor the item stands on. Default: the floor whose id is the module id. */
  floor?: FloorId;
  /** Items that must be in D365 first, as "module:step". The load order uses it; a cycle fails defs.test. */
  after?: string[];
  /** The id of the explanation shown beside the step, when the general one of its kind does not say enough. */
  tip?: string;
};
export type StepDef = Common & (
  | { kind: "questions" }
  /** `copyAs`: when the project starts as a copy of a company, the building treats this step as the entity item it names (read from the source company, planned per company, written record by record). The old view keeps the object. */
  | { kind: "object"; object: ObjectId; copyAs?: EntityDef }
  | { kind: "entity"; entity: EntityDef; propose?: "posting_profiles" }
  | { kind: "manual"; items: ManualItem[] }
  /** `recon` says which comparison the sign-off makes (absent = receivables); `of` is the item whose records are compared, as "module:step". */
  | { kind: "reconcile"; recon?: "receivables" | "project"; of?: string; /** The item whose ledger accounts are expected, as "module:step". */ posting?: string }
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
  /** Done by a person, with the cockpit's values and check beside it. */
  | { state: "assist"; step: string; tick: string }
  | { state: "notUsed"; reason: string }
  | { state: "otherModule"; module: string }
  /** The same records as another item of this list. */
  | { state: "sameAs"; item: string }
  /** Daily work, not set-up. */
  | { state: "dailyWork" };
export type CoverageItem = { id: string; label: string; /** D365 menu path, as text. */ path: string; /** The name of the menu item, when it is known. */ menuItem?: string } & CoverageState;
export const COVERAGE_STATES = ["load", "ifYes", "manual", "assist", "notUsed", "otherModule", "sameAs", "dailyWork"] as const;

export type ModuleDef = {
  id: ModuleId;
  label: string;
  /** Section number in the client's requirements document, as the FRD template numbers them. A hint only; empty when the module has its own document. */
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
/** `by` null: the cockpit checked it. `reason`: a person accepted a failed check. */
export type Tick = { by: string | null; at: string; reason?: string };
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
  /** What the last reading told about each assisted item of a manual step. */
  assist?: Record<string, import("./assist").AssistState>;
  /** Which input the item uses. `input_set`: a person pressed it, so it wins over a disagreement. */
  input?: "system" | "file" | "link";
  input_set?: boolean;
  /** Overrides the entity name used to read the field list. */
  entity?: string;
  /** What reading the field list told: the OData collection (to read records back), and whether the entity is shared by every company (no dataAreaId). */
  set?: string | null;
  shared?: boolean | null;
  /** A company copy: what to do with this item. Absent = copy as it is. */
  move?: "as_is" | "change" | "skip";
  /** GL balance per currency, typed from the trial balance, for the sign-off. */
  gl?: Record<string, number>;
  /** What the reading job found about the item's list: true = D365 answered, false = no such list or no right (with D365's one line). */
  list?: { found: boolean; message: string | null; at: string } | null;
  /** The building's reading as a whole (module "build", step "check"): how many lists, how many done, and when D365 asked us to wait. */
  reading?: { at: string; lists: number; done: number; waiting_until: string | null; failed: number; message: string | null } | null;
  /** The proof that an item can be written to D365 (insert or update), from the first real write. */
  proof?: { writable: boolean; how: "insert" | "update"; at: string; message: string | null } | null;
  /** Scope as read from D365 (dataAreaId or a company field). */
  scope?: Scope | null;
  accepted?: { reason: string; by: string | null; at: string; difference: number } | null;
  /** The building's company check (module "build", step "check"): who the connection writes as and in which company, read before numbered records go. */
  context?: import("./context").ContextFacts | null;
  /** Customer posting profiles: the receivables account was proposed, and whether the user confirmed it. `why` is the AI's one line per group. */
  posting?: { mode: "one" | "group"; confirmed: boolean; why: Record<string, string>; missing: string[] } | null;
};

export type CopyChoice = "as_is" | "change" | "skip";
/** One item of a copy. `changes`: per new company code, field -> value that replaces the source value. */
export type CopyItem = { choice: CopyChoice; why: string; changes: Record<string, Record<string, string>> };
export type RefusedRecord = { key: string; status: number; message: string; kind?: string };
export type PushState = {
  ticket: string | null; company: string; at: string; state: "running" | "done" | "failed"; message: string | null;
  /** Set-up items written record by record: what happened, and the read-back that decides "loaded". */
  sent?: number; already?: number; updated?: number; left_alone?: number;
  refused?: RefusedRecord[]; refused_count?: number; read_back_at?: string | null; system?: "test" | "live";
  /** Fields D365 said cannot be written, left out of a record and sent again (section 4.3). */
  dropped?: string[];
  /** One plain sentence about a refusal the cockpit has no wording for, asked once when the item stopped. Never needed to load. */
  explained?: string | null;
};

export type StepState = "off" | "waits" | "todo" | "doing" | "done";
export type StepStatus = { state: StepState; label: string; blocked: string | null };
