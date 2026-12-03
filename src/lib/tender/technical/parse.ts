import {
  ACTION_KINDS, BID_ASKS, BID_LIMITS, BID_SIZES, REQUIREMENT_STATUSES,
  type ActionInput, type ActionStatus, type ActivityInput, type FileStartInput, type RegisterInput, type RequirementInput, type SetupInput, type TechnicalResult,
} from "./types";

// The strict reading of every technical-bid request body. PURE. Only the fields named here are ever taken from a body (anything else, a
// tenant or user id included, is ignored), and every length and range is the one the CHECKs of migration 0264 hold.

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

export const TEXT_MAX = {
  requirementTitle: 200, actionTitle: 300, detail: 2000, department: 80, answerNote: 4000, sourceRef: 120, fileName: 255, docType: 80, mime: 150,
  activityName: 200, equipment: 300, registerTitle: 300, cover: 1000, overrideReason: 500,
} as const;

export const ACTION_PATCH_STATUSES = ["open", "done", "dismissed"] as const;
const REGISTER_KINDS = ["review", "deviation", "risk"] as const;
const REGISTER_STATUSES = ["todo", "doing", "done"] as const;
const LEVELS = ["low", "medium", "high"] as const;
const ACTIVITY_SOURCES = ["planner", "costing", "import"] as const;
const RESULTS = ["pending", "passed", "failed"] as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);

type Rule = (v: unknown) => Parsed<unknown>;
type Spec = Record<string, Rule>;

const good = <T,>(value: T): Parsed<T> => ({ ok: true, value });
const bad = (error: string): { ok: false; error: string } => ({ ok: false, error });
const blank = (v: unknown) => v === null || v === undefined || (typeof v === "string" && v.trim() === "");

// A NUL byte cannot be stored in Postgres; other control characters have no business in a title.
const tidy = (s: string, multiline: boolean) =>
  (multiline ? s.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f]/g, "") : s.replace(/[\u0000-\u001f]+/g, " ")).trim();

const text = (label: string, max: number, opts: { required?: boolean; multiline?: boolean } = {}): Rule => (v) => {
  if (v !== null && v !== undefined && typeof v !== "string") return bad(`${label} must be text`);
  const s = typeof v === "string" ? tidy(v, !!opts.multiline) : "";
  if (!s) return opts.required ? bad(`${label} is required`) : good(null);
  return s.length > max ? bad(`${label} is too long (${max} characters at most)`) : good(s);
};

const asNumber = (v: unknown): number | null => {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v.trim())) return Number(v.trim());
  return null;
};

type NumberOpts = { min: number; max: number; integer?: boolean; empty: "null" | "zero" | "refuse" };
const num = (label: string, o: NumberOpts): Rule => (v) => {
  if (blank(v)) return o.empty === "null" ? good(null) : o.empty === "zero" ? good(0) : bad(`${label} is required`);
  const n = asNumber(v);
  if (n === null) return bad(`${label} must be a number`);
  if (o.integer && !Number.isInteger(n)) return bad(`${label} must be a whole number`);
  if (n < o.min || n > o.max) return bad(`${label} must be between ${o.min} and ${o.max}`);
  return good(o.integer ? n : Math.round(n * 100) / 100);
};

const flag = (label: string): Rule => (v) => (typeof v === "boolean" ? good(v) : bad(`${label} must be true or false`));

const oneOf = (label: string, list: readonly string[], opts: { nullable?: boolean } = {}): Rule => (v) => {
  if (opts.nullable && blank(v)) return good(null);
  return typeof v === "string" && list.includes(v) ? good(v) : bad(`${label} must be one of: ${list.join(", ")}`);
};

const date = (label: string): Rule => (v) => {
  if (blank(v)) return good(null);
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return bad(`${label} must be a date (YYYY-MM-DD)`);
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v && v >= "1900-01-01" ? good(v) : bad(`${label} is not a real date`);
};

const ref = (label: string): Rule => (v) => (blank(v) ? good(null) : isUuid(v) ? good(v.toLowerCase()) : bad(`${label} is not a valid id`));

const objectOf = (body: unknown): Record<string, unknown> | null => (body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null);

/** Reads only the fields of the spec. `required` fields must be there for a create; a patch takes whatever of the spec is present. */
function read<T>(body: unknown, spec: Spec, required: readonly string[], partial: boolean): Parsed<T> {
  const b = objectOf(body);
  if (!b) return bad("Send the details as a JSON object");
  const out: Record<string, unknown> = {};
  for (const [key, rule] of Object.entries(spec)) {
    const present = Object.prototype.hasOwnProperty.call(b, key) && b[key] !== undefined;
    if (!present && (partial || !required.includes(key))) continue;
    const r = rule(b[key]);
    if (!r.ok) return r;
    out[key] = r.value;
  }
  if (partial && Object.keys(out).length === 0) return bad("Nothing to change");
  return good(out as T);
}

const SETUP: Spec = {
  ask: oneOf("What the client asks for", BID_ASKS),
  size: oneOf("The size of the bid", BID_SIZES),
  pass_mark: num("The pass mark", { min: 0, max: 1000, empty: "null" }),
  supervision_people: num("Supervision people", { min: 0, max: 10000, integer: true, empty: "zero" }),
};
export const parseSetup = (body: unknown) => read<SetupInput>(body, SETUP, ["ask", "size"], false);

export function parseAiReading(body: unknown): Parsed<{ allow: boolean }> {
  return read<{ allow: boolean }>(body, { allow: flag("allow") }, ["allow"], false);
}

const REQUIREMENT: Spec = {
  title: text("The title", TEXT_MAX.requirementTitle, { required: true }),
  points: num("Points", { min: 0, max: 1000, empty: "zero" }),
  mandatory: flag("Mandatory"),
  department: text("The department", TEXT_MAX.department),
  owner_user_id: ref("The owner"),
  due_date: date("The due date"),
  status: oneOf("The status", REQUIREMENT_STATUSES),
  answer_note: text("The answer note", TEXT_MAX.answerNote, { multiline: true }),
  source_file_id: ref("The source document"),
  source_ref: text("The source reference", TEXT_MAX.sourceRef),
  source_page: num("The source page", { min: 1, max: 1_000_000, integer: true, empty: "null" }),
  sort_order: num("The position", { min: 0, max: 1_000_000, integer: true, empty: "zero" }),
};
export const parseRequirement = (body: unknown) => read<RequirementInput>(body, REQUIREMENT, ["title"], false);
export const parseRequirementPatch = (body: unknown) => read<Partial<RequirementInput>>(body, REQUIREMENT, [], true);

const ACTION: Spec = {
  kind: oneOf("The kind", ACTION_KINDS),
  title: text("The title", TEXT_MAX.actionTitle, { required: true }),
  detail: text("The detail", TEXT_MAX.detail, { multiline: true }),
  owner_user_id: ref("The owner"),
  department: text("The department", TEXT_MAX.department),
  due_date: date("The due date"),
  points: num("Points", { min: 0, max: 1000, empty: "null" }),
  mandatory: flag("Mandatory"),
};
export type ActionPatch = Partial<ActionInput> & { status?: Exclude<ActionStatus, "suggested"> };
export const parseAction = (body: unknown) => read<ActionInput>(body, ACTION, ["kind", "title"], false);
export const parseActionPatch = (body: unknown) => read<ActionPatch>(body, { ...ACTION, status: oneOf("The status", ACTION_PATCH_STATUSES) }, [], true);

export function parseAssign(body: unknown): Parsed<{ ids: string[]; owners: Record<string, string> }> {
  const b = objectOf(body);
  if (!b || !Array.isArray(b.ids) || b.ids.length === 0) return bad("Choose at least one item");
  if (b.ids.length > BID_LIMITS.actions) return bad(`Choose up to ${BID_LIMITS.actions} items at a time`);
  if (!b.ids.every(isUuid)) return bad("Each item must be a valid id");
  const ids = [...new Set((b.ids as string[]).map((x) => x.toLowerCase()))];
  const owners: Record<string, string> = {};
  if (b.owners !== undefined && b.owners !== null) {
    const given = objectOf(b.owners);
    if (!given) return bad("owners must pair an item with a person");
    for (const [key, value] of Object.entries(given)) {
      const id = key.toLowerCase();
      if (!ids.includes(id) || blank(value)) continue;
      if (!isUuid(value)) return bad("Each owner must be a valid id");
      owners[id] = value.toLowerCase();
    }
  }
  return good({ ids, owners });
}

const FILE_START: Spec = {
  name: text("The file name", TEXT_MAX.fileName, { required: true }),
  size: num("The file size", { min: 1, max: Number.MAX_SAFE_INTEGER, integer: true, empty: "refuse" }),
  mime: text("The file type", TEXT_MAX.mime),
  kind: oneOf("The kind of file", ["client", "answer"]),
  requirement_id: ref("The requirement"),
  addendum_no: num("The addendum number", { min: 1, max: 999, integer: true, empty: "null" }),
};
export const parseFileStart = (body: unknown) => read<FileStartInput>(body, FILE_START, ["name", "size", "kind"], false);

export type FilePatch = { doc_type?: string | null; addendum_no?: number | null; requirement_id?: string | null };
export const parseFilePatch = (body: unknown) =>
  read<FilePatch>(body, { doc_type: text("The document type", TEXT_MAX.docType), addendum_no: FILE_START.addendum_no, requirement_id: FILE_START.requirement_id }, [], true);

const ACTIVITY: Spec = {
  name: text("The name", TEXT_MAX.activityName, { required: true }),
  start_week: num("The start week", { min: 1, max: 520, integer: true, empty: "refuse" }),
  weeks: num("The number of weeks", { min: 1, max: 520, integer: true, empty: "refuse" }),
  people: num("People", { min: 0, max: 10000, integer: true, empty: "zero" }),
  man_hours: num("Man-hours", { min: 0, max: 9_999_999_999, empty: "zero" }),
  equipment: text("The equipment", TEXT_MAX.equipment),
  source: oneOf("The source", ACTIVITY_SOURCES),
  sort_order: REQUIREMENT.sort_order,
};
export const parseActivity = (body: unknown) => read<ActivityInput>(body, ACTIVITY, ["name", "start_week", "weeks"], false);
export const parseActivityPatch = (body: unknown) => read<Partial<ActivityInput>>(body, ACTIVITY, [], true);

const REGISTER: Spec = {
  kind: oneOf("The kind", REGISTER_KINDS),
  title: text("The title", TEXT_MAX.registerTitle, { required: true }),
  department: text("The department", TEXT_MAX.department),
  status: oneOf("The status", REGISTER_STATUSES),
  cover: text("How it is covered", TEXT_MAX.cover, { multiline: true }),
  likelihood: oneOf("Likelihood", LEVELS, { nullable: true }),
  impact: oneOf("Impact", LEVELS, { nullable: true }),
  amount: num("The allowance", { min: 0, max: 999_999_999_999, empty: "null" }),
  owner_user_id: ref("The owner"),
  sort_order: REQUIREMENT.sort_order,
};
export const parseEntry = (body: unknown) => read<RegisterInput>(body, REGISTER, ["kind", "title"], false);
export const parseEntryPatch = (body: unknown) => read<Partial<RegisterInput>>(body, REGISTER, [], true);

export type SubmissionOp =
  | { op: "files_checked"; value: boolean }
  | { op: "override"; reason: string }
  | { op: "clear_override" }
  | { op: "technical_result"; result: TechnicalResult };

export function parseSubmissionOp(body: unknown): Parsed<SubmissionOp> {
  const b = objectOf(body);
  switch (b?.op) {
    case "files_checked":
      return typeof b.value === "boolean" ? good({ op: "files_checked", value: b.value }) : bad("value must be true or false");
    case "override": {
      const reason = text("The reason", TEXT_MAX.overrideReason, { required: true, multiline: true })(b.reason);
      return reason.ok ? good({ op: "override", reason: reason.value as string }) : reason;
    }
    case "clear_override":
      return good({ op: "clear_override" });
    case "technical_result":
      return (RESULTS as readonly unknown[]).includes(b.result) ? good({ op: "technical_result", result: b.result as TechnicalResult }) : bad(`result must be one of: ${RESULTS.join(", ")}`);
    default:
      return bad("Say what to do: files_checked, override, clear_override or technical_result");
  }
}
