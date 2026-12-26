import type { ObjectId, ObjectView, ProposalItem, Scalar } from "../contract";
import type { FileSummary } from "./store";
import type { Recon } from "./recon";
import type { ProjectRecon } from "./reconProject";
import type { Issue } from "./entity";
import type { Existence, ExistsRow, ExistsSummary } from "./existing";
import type { PushItem } from "./push";
import type { ModuleId, StepKind, StepStatus } from "./types";

// What the screens read. The module's own definition is not sent whole: the engine has already turned it into what the user sees.

export type FileView = { id: string; name: string; kind: "requirements" | "data" | "other"; size: number; module: string | null; step: string | null; step_label: string | null; rows: number; columns: number; summary: FileSummary; created_at: string; /** A requirements document whose bytes are kept, so it can be read again. */ stored?: boolean; /** Read from a link, so it can be read again. */ linked?: boolean };
export type ModuleCard = {
  id: ModuleId; label: string; frd: string; available: boolean;
  /** The new system cannot take this module (a module with no Business Central form). */
  target_ok: boolean;
  steps: number; done: number; open_questions: number; from_doc: number; from_data: number;
  state: "planned" | "not_started" | "in_progress" | "ready" | "done";
  /** Section of the requirements document that was read for this module. */
  section: string | null;
};
export type ModulesView = { files: FileView[]; modules: ModuleCard[]; sections: { number: string; title: string; module: string }[]; ai: boolean };

export type SourceChip = { text: string; kind: "doc" | "data" | "user" | "none"; detail: string | null };
export type QuestionView = { key: string; label: string; sub: string | null; group: string; options: string[]; value: string | null; source: SourceChip; verified: boolean | null };
export type PrereqView = { id: string; label: string; sub: string; section: string | null; done: boolean; status: string; kind: "object" | "confirm"; object: ObjectId | null; done_by: string | null; done_at: string | null };
export type StepView = {
  id: string; label: string; group: string; kind: StepKind; section: string | null; status: StepStatus;
  /** Where in Template > File > AI mapping > Check > Approve this step is, 0..5 (5 = approved). Null for steps that are not data. */
  stage: number | null;
  object: ObjectId | null; entity: string | null;
  file: string | null; rows: number; ready: number | null;
};
/** One D365 menu item the cockpit loads (or would, if the answer were yes), with the state of the step that does it. */
export type WhatRow = {
  id: string; label: string; step: string; kind: StepKind; status: StepStatus; off: boolean; note: string | null;
  /** A company copy only: where D365 keeps the item and what the copy does with it. */
  move: "shared" | "as_is" | "change" | "skip" | null;
};
export type NotDoneItem = { id: string; label: string; path: string; kind: "manual" | "notUsed" | "otherModule" | "other"; note: string | null; ticked: boolean | null; step: string | null; tick: string | null };
export type WhatGroup = { path: string; rows: WhatRow[] };
export type WhatView = {
  groups: WhatGroup[];
  /** Steps that are not menu items: the sign-off. */
  signoff: { id: string; label: string; status: StepStatus }[];
  not_done: { manual: number; notUsed: number; otherModule: number; other: number; total: number; items: NotDoneItem[] };
};
export type ModuleView = {
  id: ModuleId; label: string; frd: string; target_ok: boolean; target_note: string | null;
  prereqs: PrereqView[]; questions: QuestionView[]; steps: StepView[]; what: WhatView;
  /** Rows D365 would refuse, over every file of the module; refused records of an object step are counted there too. */
  problems: number;
  /** A company copy: the new companies, the first first. Null for any other migration. */
  copy: { code: string; name: string; currency: string }[] | null;
  summary: { needed: number; done: number; open_questions: number; from_doc: number; from_data: number; prereqs_open: number };
  gate: { ok: boolean; why: string | null };
  cutover: string | null; access: "bridge" | "online" | "files";
};

export type FieldLine = { name: string; label: string; type: string; required: boolean; key: boolean; source: string | null; fixed: string | null };
export type ManualLine = { id: string; label: string; detail: string; d365: string; link: string | null; by: string | null; at: string | null };
export type PostingLine = { group: string | null; account: string; description: string; why: string | null };
export type StepDetail = {
  id: string; label: string; kind: StepKind; entity: { name: string; fields: number; core: boolean; can_read: boolean; read_name: string | null } | null;
  object: { id: ObjectId; view: ObjectView | null } | null;
  file: { name: string; rows: number; columns: string[] } | null;
  fields: FieldLine[];
  prefill: number;
  proposal: { items: ProposalItem[]; note: string | null } | null;
  checked: { ready: number; problems: number; at: string; sample: string[] } | null;
  preview: Record<string, Scalar>[];
  manual: ManualLine[] | null;
  posting: { mode: "one" | "group" | null; lines: PostingLine[]; confirmed: boolean; missing: string[]; accounts: { number: string; name: string }[] } | null;
  recon: (Recon & { accepted: { reason: string; at: string; difference: number } | null; typed: Record<string, number> }) | null;
  project_recon: (ProjectRecon & { accepted: { reason: string; at: string; difference: number } | null }) | null;
  /** The id of the step's own explanation; null = the general one of its kind. */
  tip: string | null;
  approved: { by: string | null; at: string | null } | null;
  can_approve: boolean;
  why_not: string | null;
  /** What the load does with this step. */
  load: "run" | "download";
};

/** What dropping one file did. */
export type Intake = {
  name: string; kind: "requirements" | "data" | "other";
  placed: { module: string; step: string; label: string } | null;
  rows: number; answers: number; refused: number; note: string | null;
  /** Data steps to choose from when a data file was not placed. */
  choices: { module: string; step: string; label: string }[];
  /** Read again found the file different: nothing was replaced yet. */
  changed?: boolean;
};

// ---- corrections, what D365 has, push -----------------------------------------------------------------------------------------------------

export type IssueView = Issue & { line: number; fixable: boolean };
export type CorrectionStep = {
  id: string; label: string; kind: "entity" | "object"; rows: number; problems: number;
  fields: { name: string; label: string }[]; kinds: { kind: Issue["kind"]; rows: number }[];
  issues: IssueView[]; more: number;
  /** Shown before a correction to a shared item is saved: it changes the item for every company. */
  shared_warning: string | null;
  /** An object step is corrected on its own records screen. */
  object: string | null;
};
export type CorrectionsView = { steps: CorrectionStep[] };

export type ExistsStep = {
  id: string; label: string; kind: "entity" | "object";
  /** read: compared; nofile: nothing to compare yet; unreadable: D365 could not say (or the collection is not known), see note. */
  state: "read" | "nofile" | "unreadable"; note: string | null;
  summary: ExistsSummary | null; rows: (ExistsRow & { state: Existence })[]; more: number;
};
export type ExistsView = { company: string | null; companies: string[]; steps: ExistsStep[]; read_at: string | null };

export type PushView = {
  company: string | null; companies: string[];
  items: PushItem[]; next: PushItem | null;
  /** Why the button is locked; null = it may be pressed. */
  lock: string | null;
  running: boolean;
};
export type PushResult = { view: PushView; did: { how: PushItem["how"]; step: string; label: string; url: string | null } };
