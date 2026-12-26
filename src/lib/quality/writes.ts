import { agesProblem } from "./strength";
import { isPerSubject } from "./template";
import { DISPOSITIONS, LIMITS, QUALITY_STAGES, type Answer, type CheckResult, type ItemKind, type QualityStage, type TemplateDef, type TemplateItem } from "./types";
import type { Parsed } from "./template";

// Every request body of the module, checked before anything is read or written. Pure. Ids are only shape-checked here: the route proves
// each one belongs to the workspace.

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID_RE.test(v);
export const isIsoDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
export const today = (): string => new Date().toISOString().slice(0, 10);

type Body = Record<string, unknown>;
const bad = (error: string): { ok: false; error: string } => ({ ok: false, error });
const ok = <T>(value: T): { ok: true; value: T } => ({ ok: true, value });
export const isObj = (v: unknown): v is Body => !!v && typeof v === "object" && !Array.isArray(v);
const EMAIL_RE = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;

/** A trimmed text or null; `undefined` when it is longer than allowed or not a text. */
function text(v: unknown, max: number): string | null | undefined {
  if (v === null || v === undefined) return null;
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  if (t.length > max) return undefined;
  return t || null;
}
const numberIn = (v: unknown, min: number, max: number): number | null | undefined => {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) && n >= min && n <= max ? n : undefined;
};

/** Only the workspace's own custom fields may arrive in custom_data. */
export const cfOnly = (raw: unknown): Record<string, unknown> =>
  isObj(raw) ? Object.fromEntries(Object.entries(raw).filter(([k]) => k.startsWith("cf_"))) : {};

/** Optional text fields of a body, each with its limit; only the keys present are returned. */
function texts(body: Body, fields: readonly (readonly [string, number])[]): Parsed<Record<string, string | null>> {
  const out: Record<string, string | null> = {};
  for (const [key, max] of fields) {
    if (!(key in body)) continue;
    const v = text(body[key], max);
    if (v === undefined) return bad(`${key.replace(/_/g, " ")} is at most ${max} characters`);
    out[key] = v;
  }
  return ok(out);
}

// ── Subjects ─────────────────────────────────────────────────────────────

export type SubjectInput = { plan_entry_id: string } | { element_item_id: string; piece_no: number } | { label: string };

export function parseSubjects(raw: unknown): Parsed<SubjectInput[]> {
  if (raw === undefined || raw === null) return ok([]);
  if (!Array.isArray(raw)) return bad("Pieces are a list");
  if (raw.length > LIMITS.subjects) return bad(`At most ${LIMITS.subjects} pieces`);
  const out: SubjectInput[] = [];
  const seen = new Set<string>();
  for (const s of raw) {
    if (!isObj(s)) return bad("A piece is not readable");
    let next: SubjectInput;
    let key: string;
    if (s.plan_entry_id !== undefined) {
      if (!isUuid(s.plan_entry_id)) return bad("A planned piece is not readable");
      next = { plan_entry_id: s.plan_entry_id };
      key = `p:${s.plan_entry_id}`;
    } else if (s.element_item_id !== undefined) {
      const no = numberIn(s.piece_no, 1, 1_000_000);
      if (!isUuid(s.element_item_id) || !no || !Number.isInteger(no)) return bad("A piece is not readable");
      next = { element_item_id: s.element_item_id, piece_no: no };
      key = `e:${s.element_item_id}:${no}`;
    } else {
      const label = text(s.label, 120);
      if (!label) return bad("A piece needs a label of at most 120 characters");
      next = { label };
      key = `l:${label.toLowerCase()}`;
    }
    if (seen.has(key)) return bad("The same piece is listed twice");
    seen.add(key);
    out.push(next);
  }
  return ok(out);
}

/** The item codes a typed piece label can mean: the whole label, else "CODE #n" or "CODE n" as piece n of CODE. */
export function pieceCodes(label: string): { sku: string; pieceNo: number | null }[] {
  const whole = label.trim();
  const out: { sku: string; pieceNo: number | null }[] = [{ sku: whole, pieceNo: null }];
  const m = /^(.*\S)\s+#?(\d{1,6})$/.exec(whole);
  if (m && Number(m[2]) > 0) out.push({ sku: m[1], pieceNo: Number(m[2]) });
  return out;
}

// ── Checks ───────────────────────────────────────────────────────────────

export type CheckCreate = {
  template_id: string;
  client_id: string | null;
  check_date: string;
  project_id: string | null;
  recheck_of: string | null;
  project_label: string | null;
  place_label: string | null;
  bay_label: string | null;
  source_ref: string | null;
  subjects: SubjectInput[];
};

export function parseCheckCreate(raw: unknown): Parsed<CheckCreate> {
  if (!isObj(raw)) return bad("Invalid body");
  if (!isUuid(raw.template_id)) return bad("Choose a template");
  for (const k of ["client_id", "project_id", "recheck_of"] as const) if (raw[k] !== undefined && raw[k] !== null && raw[k] !== "" && !isUuid(raw[k])) return bad(`${k.replace(/_/g, " ")} is not readable`);
  if (raw.check_date !== undefined && !isIsoDay(raw.check_date)) return bad("The date is not readable");
  const t = texts(raw, [["project_label", 200], ["place_label", 120], ["bay_label", 60], ["source_ref", 120]]);
  if (!t.ok) return t;
  const subjects = parseSubjects(raw.subjects);
  if (!subjects.ok) return subjects;
  const id = (v: unknown) => (isUuid(v) ? v : null);
  return ok({
    template_id: raw.template_id,
    client_id: id(raw.client_id),
    check_date: isIsoDay(raw.check_date) ? raw.check_date : today(),
    project_id: id(raw.project_id),
    recheck_of: id(raw.recheck_of),
    project_label: t.value.project_label ?? null,
    place_label: t.value.place_label ?? null,
    bay_label: t.value.bay_label ?? null,
    source_ref: t.value.source_ref ?? null,
    subjects: subjects.value,
  });
}

function cleanValue(kind: ItemKind, item: TemplateItem, v: unknown): Answer["v"] {
  if (v === null || v === undefined || v === "") return null;
  if (kind === "ok") return v === "ok" || v === "nok" || (v === "na" && item.na !== false) ? v : null;
  if (kind === "number" || kind === "measure") {
    const n = typeof v === "number" ? v : Number(v);
    return Number.isFinite(n) && Math.abs(n) < 1e12 ? n : null;
  }
  if (typeof v !== "string") return null;
  if (kind === "choice") return item.options?.includes(v) ? v : null;
  if (kind === "date") return isIsoDay(v) ? v : null;
  if (kind === "time") return /^\d{2}:\d{2}(:\d{2})?$/.test(v) ? v : null;
  if (kind === "photo") return null;
  return v.slice(0, LIMITS.note);
}

/** Keeps only the answers the check's own definition and subjects can hold. */
export function sanitizeResult(raw: unknown, def: TemplateDef, subjectIds: readonly string[]): CheckResult {
  const r = isObj(raw) ? raw : {};
  const answer = (item: TemplateItem, a: unknown): Answer | null => {
    if (!isObj(a)) return null;
    const v = cleanValue(item.kind, item, a.v);
    const note = typeof a.note === "string" ? a.note.slice(0, LIMITS.note) : "";
    if (v === null && !note) return null;
    return note ? { v, note } : { v };
  };
  const pickItems = (items: TemplateItem[], src: unknown): Record<string, Answer> => {
    const out: Record<string, Answer> = {};
    if (!isObj(src)) return out;
    for (const item of items) {
      const a = answer(item, src[item.id]);
      if (a) out[item.id] = a;
    }
    return out;
  };
  const flat = def.sections.filter((s) => !s.repeat);
  const checkItems = flat.flatMap((s) => s.items.filter((i) => !isPerSubject(s, i)));
  const subjectItems = flat.flatMap((s) => s.items.filter((i) => isPerSubject(s, i)));
  const out: CheckResult = { check: pickItems(checkItems, r.check), subjects: {}, rows: {} };
  const subs = isObj(r.subjects) ? r.subjects : {};
  for (const sid of subjectIds) {
    const a = pickItems(subjectItems, subs[sid]);
    if (Object.keys(a).length) out.subjects![sid] = a;
  }
  const rows = isObj(r.rows) ? r.rows : {};
  for (const s of def.sections) {
    if (!s.repeat) continue;
    const list = rows[s.id];
    if (Array.isArray(list)) out.rows![s.id] = list.slice(0, s.repeat.max).map((row) => pickItems(s.items, row));
  }
  return out;
}

export type CheckPatch = { result?: unknown; custom_data?: Record<string, unknown>; check_date?: string } & Partial<Record<"comment" | "place_label" | "bay_label" | "source_ref" | "project_label", string | null>>;

export function parseCheckPatch(raw: unknown): Parsed<CheckPatch> {
  if (!isObj(raw)) return bad("Invalid body");
  const t = texts(raw, [["comment", LIMITS.comment], ["place_label", 120], ["bay_label", 60], ["source_ref", 120], ["project_label", 200]]);
  if (!t.ok) return t;
  const out: CheckPatch = { ...t.value };
  if ("check_date" in raw) {
    if (!isIsoDay(raw.check_date)) return bad("The date is not readable");
    out.check_date = raw.check_date;
  }
  if ("result" in raw) out.result = raw.result;
  if ("custom_data" in raw) out.custom_data = cfOnly(raw.custom_data);
  return ok(out);
}

// ── Test samples ─────────────────────────────────────────────────────────

export type SampleCreate = {
  mix_ref: string;
  cast_date: string;
  required_mpa: number;
  specimen: "cylinder" | "cube";
  diameter_mm: number | null;
  height_mm: number | null;
  side_mm: number | null;
  ages: number[];
  specimens_per_age: number;
  slump_mm: number | null;
  concrete_temp_c: number | null;
  air_temp_c: number | null;
  project_id: string | null;
  project_label: string | null;
  place_label: string | null;
  shift: string | null;
  note: string | null;
  check_id: string | null;
  subjects: SubjectInput[];
};

export function parseSampleCreate(raw: unknown): Parsed<SampleCreate> {
  if (!isObj(raw)) return bad("Invalid body");
  const mix = text(raw.mix_ref, 80);
  if (!mix) return bad("Give the mix reference");
  if (!isIsoDay(raw.cast_date)) return bad("Give the cast date");
  const required = numberIn(raw.required_mpa, 0.01, 1000);
  if (!required) return bad("Give the required strength in MPa");
  const specimen = raw.specimen === "cube" ? "cube" : "cylinder";
  const diameter = specimen === "cylinder" ? numberIn(raw.diameter_mm ?? 150, 1, 2000) : null;
  const height = specimen === "cylinder" ? numberIn(raw.height_mm ?? 300, 1, 4000) : null;
  const side = specimen === "cube" ? numberIn(raw.side_mm ?? 150, 1, 2000) : null;
  if (specimen === "cylinder" ? !diameter || !height : !side) return bad("Give the size of the specimen");
  const ages = raw.ages === undefined || raw.ages === null ? [3, 7, 28] : raw.ages;
  const agesBad = agesProblem(ages);
  if (agesBad) return bad(agesBad);
  const per = numberIn(raw.specimens_per_age ?? 3, 1, 6);
  if (!per || !Number.isInteger(per)) return bad("Specimens per age are 1 to 6");
  const slump = numberIn(raw.slump_mm, 0, 1000);
  const concrete = numberIn(raw.concrete_temp_c, -50, 200);
  const air = numberIn(raw.air_temp_c, -50, 100);
  if (slump === undefined || concrete === undefined || air === undefined) return bad("Slump or a temperature is out of range");
  for (const k of ["project_id", "check_id"] as const) if (raw[k] && !isUuid(raw[k])) return bad(`${k.replace(/_/g, " ")} is not readable`);
  const t = texts(raw, [["project_label", 200], ["place_label", 120], ["shift", 30], ["note", 1000]]);
  if (!t.ok) return t;
  const subjects = parseSubjects(raw.subjects);
  if (!subjects.ok) return subjects;
  return ok({
    mix_ref: mix, cast_date: raw.cast_date, required_mpa: required, specimen,
    diameter_mm: diameter ?? null, height_mm: height ?? null, side_mm: side ?? null,
    ages: ages as number[], specimens_per_age: per, slump_mm: slump, concrete_temp_c: concrete, air_temp_c: air,
    project_id: isUuid(raw.project_id) ? raw.project_id : null, check_id: isUuid(raw.check_id) ? raw.check_id : null,
    project_label: t.value.project_label ?? null, place_label: t.value.place_label ?? null, shift: t.value.shift ?? null, note: t.value.note ?? null,
    subjects: subjects.value,
  });
}

export type ResultsInput = { age_days: number; tested_on: string; specimens: { no: number; weight_g: number | null; load_kn: number }[] };

export function parseResults(raw: unknown, sample: { ages: number[]; specimens_per_age: number; cast_date: string }): Parsed<ResultsInput> {
  if (!isObj(raw)) return bad("Invalid body");
  const age = Number(raw.age_days);
  if (!sample.ages.includes(age)) return bad("That age is not one of this sample's test ages");
  if (!isIsoDay(raw.tested_on)) return bad("Give the test date");
  if (raw.tested_on < sample.cast_date.slice(0, 10)) return bad("The test date is before the cast date");
  if (!Array.isArray(raw.specimens) || raw.specimens.length > sample.specimens_per_age) return bad(`At most ${sample.specimens_per_age} specimens at this age`);
  const specimens: ResultsInput["specimens"] = [];
  for (const s of raw.specimens) {
    if (!isObj(s)) return bad("A specimen is not readable");
    const no = Number(s.no);
    if (!Number.isInteger(no) || no < 1 || no > sample.specimens_per_age || specimens.some((x) => x.no === no)) return bad("A specimen number is not readable");
    const load = numberIn(s.load_kn, 0.01, 100_000);
    const weight = numberIn(s.weight_g, 0.1, 1_000_000);
    if (load === undefined || weight === undefined) return bad("A load or a weight is out of range");
    if (load === null) continue;
    specimens.push({ no, load_kn: load, weight_g: weight });
  }
  return ok({ age_days: age, tested_on: raw.tested_on, specimens });
}

// ── NCRs ─────────────────────────────────────────────────────────────────

const NCR_TEXTS = [
  ["description", 4000], ["raised_dept", 80], ["against_dept", 80], ["cause", 80], ["disposition_note", 2000], ["correction", 2000],
  ["correction_owner", 120], ["root_cause", 2000], ["corrective_action", 2000], ["corrective_owner", 120], ["cost_note", 500],
] as const;
const NCR_DATES = ["correction_target", "correction_done", "corrective_target", "corrective_done"] as const;

export type NcrCreate = {
  title: string;
  description: string | null;
  against_dept: string | null;
  cause: string | null;
  raised_dept: string | null;
  project_id: string | null;
  project_label: string | null;
  check_id: string | null;
  check_item: string | null;
  sample_id: string | null;
  hold: boolean;
  subjects: SubjectInput[];
  copy_file_ids: string[];
};

export function parseNcrCreate(raw: unknown): Parsed<NcrCreate> {
  if (!isObj(raw)) return bad("Invalid body");
  const title = text(raw.title, 200);
  if (!title) return bad("Give the NCR a title");
  for (const k of ["project_id", "check_id", "sample_id"] as const) if (raw[k] && !isUuid(raw[k])) return bad(`${k.replace(/_/g, " ")} is not readable`);
  const t = texts(raw, [["description", 4000], ["against_dept", 80], ["cause", 80], ["raised_dept", 80], ["project_label", 200], ["check_item", 200]]);
  if (!t.ok) return t;
  const subjects = parseSubjects(raw.subjects);
  if (!subjects.ok) return subjects;
  const files = Array.isArray(raw.copy_file_ids) ? raw.copy_file_ids : [];
  if (files.length > LIMITS.files || !files.every(isUuid)) return bad("The photos to copy are not readable");
  if (files.length && !isUuid(raw.check_id)) return bad("Photos are copied from a check");
  const id = (v: unknown) => (isUuid(v) ? v : null);
  return ok({
    title, description: t.value.description ?? null, against_dept: t.value.against_dept ?? null, cause: t.value.cause ?? null,
    raised_dept: t.value.raised_dept ?? null, project_label: t.value.project_label ?? null, check_item: t.value.check_item ?? null,
    project_id: id(raw.project_id), check_id: id(raw.check_id), sample_id: id(raw.sample_id), hold: raw.hold !== false,
    subjects: subjects.value, copy_file_ids: [...new Set(files as string[])],
  });
}

export function parseNcrPatch(raw: unknown): Parsed<Record<string, unknown>> {
  if (!isObj(raw)) return bad("Invalid body");
  const t = texts(raw, NCR_TEXTS);
  if (!t.ok) return t;
  const out: Record<string, unknown> = { ...t.value };
  if ("title" in raw) {
    const title = text(raw.title, 200);
    if (!title) return bad("Give the NCR a title");
    out.title = title;
  }
  if ("disposition" in raw) {
    const d = raw.disposition === null || raw.disposition === "" ? null : DISPOSITIONS.find((x) => x === raw.disposition);
    if (d === undefined) return bad("Unknown disposition");
    out.disposition = d;
  }
  for (const k of NCR_DATES) {
    if (!(k in raw)) continue;
    if (raw[k] !== null && raw[k] !== "" && !isIsoDay(raw[k])) return bad("A date is not readable");
    out[k] = raw[k] || null;
  }
  if ("cost_amount" in raw) {
    const n = numberIn(raw.cost_amount, 0, 999_999_999_999);
    if (n === undefined) return bad("The cost is a number of 0 or more");
    out.cost_amount = n;
  }
  if ("hold" in raw) out.hold = raw.hold === true;
  if ("custom_data" in raw) out.custom_data = cfOnly(raw.custom_data);
  return ok(out);
}

// ── Customer RFI ─────────────────────────────────────────────────────────

export type RfiInput = { to: string[]; to_name: string | null; no: string | null; discipline: string | null; work: string; reference_docs: string | null; location: string | null; inspection_at: string | null };

export function parseRfi(raw: unknown): Parsed<RfiInput> {
  if (!isObj(raw)) return bad("Invalid body");
  const list = (Array.isArray(raw.to) ? raw.to : typeof raw.to === "string" ? raw.to.split(/[,;]/) : []).map((x) => String(x).trim()).filter(Boolean);
  const to = [...new Set(list)];
  if (!to.length || to.length > 10) return bad("Give 1 to 10 e-mail addresses");
  if (!to.every((x) => EMAIL_RE.test(x))) return bad("One of the e-mail addresses is not valid");
  const t = texts(raw, [["to_name", 120], ["no", 60], ["discipline", 80], ["work", 1000], ["reference_docs", 500], ["location", 200], ["inspection_at", 40]]);
  if (!t.ok) return t;
  if (!t.value.work) return bad("Say what is to be inspected");
  const at = t.value.inspection_at ?? null;
  if (at && Number.isNaN(Date.parse(at))) return bad("The inspection date is not readable");
  return ok({ to, to_name: t.value.to_name ?? null, no: t.value.no ?? null, discipline: t.value.discipline ?? null, work: t.value.work, reference_docs: t.value.reference_docs ?? null, location: t.value.location ?? null, inspection_at: at });
}

export type RfiAnswerInput = { code: string; comment: string | null; name: string | null; position: string | null; date: string };

export function parseRfiAnswer(raw: unknown): Parsed<RfiAnswerInput> {
  if (!isObj(raw)) return bad("Invalid body");
  const t = texts(raw, [["code", 8], ["comment", 2000], ["name", 120], ["position", 120]]);
  if (!t.ok) return t;
  if (!t.value.code) return bad("Choose the customer's code");
  if (raw.date !== undefined && raw.date !== "" && !isIsoDay(raw.date)) return bad("The date is not readable");
  return ok({ code: t.value.code, comment: t.value.comment ?? null, name: t.value.name ?? null, position: t.value.position ?? null, date: isIsoDay(raw.date) ? raw.date : today() });
}

export const isStage = (v: unknown): v is QualityStage => (QUALITY_STAGES as readonly unknown[]).includes(v);

export function parseTemplateHead(raw: unknown, opts: { partial?: boolean } = {}): Parsed<{ name?: string; code?: string | null; stage?: QualityStage; product_group?: string | null; active?: boolean }> {
  if (!isObj(raw)) return bad("Invalid body");
  const out: { name?: string; code?: string | null; stage?: QualityStage; product_group?: string | null; active?: boolean } = {};
  if (!opts.partial || "name" in raw) {
    const name = text(raw.name, 120);
    if (!name) return bad("Give the template a name");
    out.name = name;
  }
  if (!opts.partial || "stage" in raw) {
    if (!isStage(raw.stage)) return bad("Choose a stage");
    out.stage = raw.stage;
  }
  const t = texts(raw, [["code", 40], ["product_group", 40]]);
  if (!t.ok) return t;
  Object.assign(out, t.value);
  if ("active" in raw) out.active = raw.active === true;
  return ok(out);
}
