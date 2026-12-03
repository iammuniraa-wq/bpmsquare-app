// The technical bid of a tender (docs/design/technical-bid.md, migration 0264). Row types use the column names; this file is the contract
// between the routes, the screens, the AI reader, the assistant and the API surfaces. PURE: types and constants only.

export const BID_ASKS = ["technical", "commercial", "both"] as const;
export const BID_SIZES = ["simple", "complex"] as const;
export type BidAsk = (typeof BID_ASKS)[number];
export type BidSize = (typeof BID_SIZES)[number];
export const BID_ASK_LABEL: Record<BidAsk, string> = { technical: "Technical only", commercial: "Commercial only", both: "Technical and commercial" };
export const BID_SIZE_LABEL: Record<BidSize, string> = { simple: "Simple", complex: "Complex" };

export type TechnicalResult = "pending" | "passed" | "failed";

export type BidSetup = {
  opportunity_id: string;
  ask: BidAsk;
  size: BidSize;
  pass_mark: number | null;
  supervision_people: number;
  ai_reading: boolean;
  ai_allowed_by: string | null;
  ai_allowed_at: string | null;
  files_checked_by: string | null;
  files_checked_at: string | null;
  override_reason: string | null;
  override_by: string | null;
  override_at: string | null;
  technical_result: TechnicalResult;
  technical_result_at: string | null;
};

export const REQUIREMENT_STATUSES = ["todo", "doing", "ready"] as const;
export type RequirementStatus = (typeof REQUIREMENT_STATUSES)[number];
export const REQUIREMENT_STATUS_LABEL: Record<RequirementStatus, string> = { todo: "Not started", doing: "In progress", ready: "Ready" };

export type Requirement = {
  id: string;
  opportunity_id: string;
  title: string;
  points: number;
  mandatory: boolean;
  department: string | null;
  owner_user_id: string | null;
  due_date: string | null; // YYYY-MM-DD
  status: RequirementStatus;
  answer_note: string | null;
  source_file_id: string | null;
  source_ref: string | null;
  source_page: number | null;
  sort_order: number;
  created_at: string;
  updated_at: string;
};

export type FileKind = "client" | "answer";
export const FILE_STATES = ["uploading", "not_read", "read", "listed", "duplicate", "failed"] as const;
export type FileState = (typeof FILE_STATES)[number];
export const FILE_STATE_LABEL: Record<FileState, string> = { uploading: "Uploading", not_read: "Not read", read: "Read", listed: "Listed only", duplicate: "Duplicate", failed: "Cannot read" };

export type BidFile = {
  id: string;
  opportunity_id: string;
  kind: FileKind;
  requirement_id: string | null;
  name: string;
  doc_type: string | null;
  addendum_no: number | null;
  mime: string | null;
  size_bytes: number;
  pages: number | null;
  state: FileState;
  state_note: string | null;
  summary: string | null;
  ask_hint: BidAsk | null;
  created_at: string;
};

export const ACTION_KINDS = ["fact", "requirement", "task", "contract", "risk", "question", "procurement"] as const;
export type ActionKind = (typeof ACTION_KINDS)[number];
export const ACTION_KIND_LABEL: Record<ActionKind, string> = { fact: "Key fact", requirement: "Requirement", task: "Task", contract: "Contract", risk: "Risk", question: "Question to client", procurement: "Procurement" };
export type ActionStatus = "suggested" | "open" | "done" | "dismissed";
export const ACTION_STATUS_LABEL: Record<ActionStatus, string> = { suggested: "Suggested", open: "Open", done: "Done", dismissed: "Dismissed" };

export type BidAction = {
  id: string;
  opportunity_id: string;
  kind: ActionKind;
  title: string;
  detail: string | null;
  status: ActionStatus;
  owner_user_id: string | null;
  department: string | null;
  due_date: string | null;
  points: number | null;
  mandatory: boolean;
  source_file_id: string | null;
  source_page: number | null;
  source_quote: string | null;
  source_checked: boolean; // the quote was found in the extracted text; false means a person must open the page
  requirement_id: string | null;
  created_via: "person" | "ai";
  created_at: string;
};

export type ActivitySource = "planner" | "costing" | "import";
export type ScheduleActivity = {
  id: string;
  opportunity_id: string;
  name: string;
  start_week: number;
  weeks: number;
  people: number;
  man_hours: number;
  equipment: string | null;
  source: ActivitySource;
  sort_order: number;
};

export type RegisterKind = "review" | "deviation" | "risk";
export type Level = "low" | "medium" | "high";
export type RegisterStatus = "todo" | "doing" | "done";
export type RegisterEntry = {
  id: string;
  opportunity_id: string;
  kind: RegisterKind;
  title: string;
  department: string | null;
  status: RegisterStatus;
  cover: string | null;
  likelihood: Level | null;
  impact: Level | null;
  amount: number | null; // internal: never in the v1 API, MCP, Talk to data, exports of the client's envelopes or the change feed
  owner_user_id: string | null;
  sort_order: number;
};

export type BidPerson = { user_id: string; name: string; department: string | null; on_team: boolean };

export const BID_LIMITS = { files: 1000, requirements: 200, actions: 1000, activities: 200, register: 200, fileBytes: 52_428_800 } as const;
export const BID_BUCKET = "tender-bid-files";

/** GET /api/opportunities/[id]/technical */
export type TechnicalWorkspace = {
  pending: boolean; // migration 0264 not applied
  setup: BidSetup | null; // null = nobody has chosen the kind of bid; the tender behaves as commercial only
  can_edit: boolean;
  ai_available: boolean; // ai_assistant is on and a model key is configured
  currency: string;
  requirements: Requirement[];
  actions: BidAction[];
  files: BidFile[];
  activities: ScheduleActivity[];
  register: RegisterEntry[];
  people: BidPerson[];
  departments: string[];
};

// Request bodies. Every route is under /api/opportunities/[id]/technical:
//   GET    /                       -> TechnicalWorkspace
//   PUT    /setup                  SetupInput -> { setup }
//   PUT    /setup/ai-reading       { allow: boolean } -> { setup }
//   POST   /requirements           RequirementInput -> { requirement }
//   PATCH  /requirements/[rid]     Partial<RequirementInput> -> { requirement }
//   DELETE /requirements/[rid]     -> { ok: true }
//   POST   /actions                ActionInput -> { action }
//   PATCH  /actions/[aid]          Partial<ActionInput> & { status? } -> { action }
//   POST   /actions/assign         { ids: string[], owners?: Record<string, string> } -> { actions, requirements, notified: number }
//   POST   /files                  FileStartInput -> { file, upload: { path: string, token: string } }
//   POST   /files/[fid]/complete   -> { file }
//   GET    /files/[fid]            -> 303 to a short signed URL
//   PATCH  /files/[fid]            { doc_type?, addendum_no?, requirement_id? } -> { file }
//   DELETE /files/[fid]            -> { ok: true }
//   POST   /files/[fid]/read       -> { file, actions: BidAction[] }          (AI; needs setup.ai_reading)
//   POST   /schedule               ActivityInput -> { activity }
//   PATCH  /schedule/[sid]         Partial<ActivityInput> -> { activity }
//   DELETE /schedule/[sid]         -> { ok: true }
//   POST   /register               RegisterInput -> { entry }
//   PATCH  /register/[eid]         Partial<RegisterInput> -> { entry }
//   DELETE /register/[eid]         -> { ok: true }
//   GET    /submission             -> SubmissionCheck (rules.ts)
//   POST   /submission             { op: "files_checked", value: boolean } | { op: "override", reason: string } | { op: "clear_override" } | { op: "technical_result", result: TechnicalResult }
// Errors are { error: string } with 401 / 403 / 404 / 409 / 422 / 503 (503 = migration pending).
export type SetupInput = { ask: BidAsk; size: BidSize; pass_mark?: number | null; supervision_people?: number };
export type RequirementInput = { title: string; points?: number; mandatory?: boolean; department?: string | null; owner_user_id?: string | null; due_date?: string | null; status?: RequirementStatus; answer_note?: string | null; source_file_id?: string | null; source_ref?: string | null; source_page?: number | null; sort_order?: number };
export type ActionInput = { kind: ActionKind; title: string; detail?: string | null; owner_user_id?: string | null; department?: string | null; due_date?: string | null; points?: number | null; mandatory?: boolean };
export type FileStartInput = { name: string; size: number; mime?: string | null; kind: FileKind; requirement_id?: string | null; addendum_no?: number | null };
export type ActivityInput = { name: string; start_week: number; weeks: number; people?: number; man_hours?: number; equipment?: string | null; source?: ActivitySource; sort_order?: number };
export type RegisterInput = { kind: RegisterKind; title: string; department?: string | null; status?: RegisterStatus; cover?: string | null; likelihood?: Level | null; impact?: Level | null; amount?: number | null; owner_user_id?: string | null; sort_order?: number };
