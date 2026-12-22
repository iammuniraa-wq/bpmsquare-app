import { ITEM_KINDS, LIMITS, type Bound, type SectionRule, type SignoffRole, type TemplateDef, type TemplateItem, type TemplateSection } from "./types";

// The one door a template definition comes through, from the editor, the API or the starter set. Pure.

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

const ID_RE = /^[a-z0-9_]{1,40}$/;
const bad = (error: string): { ok: false; error: string } => ({ ok: false, error });
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

export const defaultRequired = (kind: TemplateItem["kind"]): boolean => kind === "ok" || kind === "measure";
export const isRequired = (i: TemplateItem): boolean => i.required ?? defaultRequired(i.kind);
export const isPerSubject = (s: TemplateSection, i: TemplateItem): boolean => !s.repeat && i.per === "subject";

function parseBound(raw: unknown, where: string): Parsed<Bound> {
  if (!isObj(raw)) return bad(`${where}: say what it is compared with`);
  if (raw.mode === "range") {
    const out: Bound = { mode: "range" };
    if (num(raw.min) !== undefined) out.min = num(raw.min);
    if (num(raw.max) !== undefined) out.max = num(raw.max);
    if (str(raw.minFrom)) out.minFrom = str(raw.minFrom);
    if (str(raw.maxFrom)) out.maxFrom = str(raw.maxFrom);
    if (out.min === undefined && out.max === undefined && !out.minFrom && !out.maxFrom) return bad(`${where}: give a lowest or a highest value`);
    if (out.min !== undefined && out.max !== undefined && out.min > out.max) return bad(`${where}: the lowest value is above the highest`);
    return { ok: true, value: out };
  }
  if (raw.mode === "nominal") {
    const tol = num(raw.tol);
    if (tol === undefined || tol < 0) return bad(`${where}: give a tolerance of 0 or more`);
    const tolKind = raw.tolKind === "pct" ? "pct" : "abs";
    if (tolKind === "pct" && tol > 100) return bad(`${where}: a percentage is at most 100`);
    const out: Bound = { mode: "nominal", tol, tolKind };
    if (num(raw.nominal) !== undefined) out.nominal = num(raw.nominal);
    if (str(raw.nominalFrom)) out.nominalFrom = str(raw.nominalFrom);
    if (out.nominal === undefined && !out.nominalFrom) return bad(`${where}: give the required value or the item it comes from`);
    return { ok: true, value: out };
  }
  return bad(`${where}: say what it is compared with`);
}

function parseItem(raw: unknown, where: string): Parsed<TemplateItem> {
  if (!isObj(raw)) return bad(`${where}: an item is not readable`);
  const id = str(raw.id);
  const label = str(raw.label);
  if (!ID_RE.test(id)) return bad(`${where}: an item has an unusable id`);
  if (!label || label.length > 120) return bad(`${where}: every item needs a label of at most 120 characters`);
  const kind = ITEM_KINDS.find((k) => k === raw.kind);
  if (!kind) return bad(`${label}: choose a kind`);
  const out: TemplateItem = { id, label, kind };
  if (raw.per === "subject") out.per = "subject";
  if (typeof raw.required === "boolean") out.required = raw.required;
  if (kind === "ok" && raw.na === false) out.na = false;
  if (str(raw.unit)) {
    if (str(raw.unit).length > 12) return bad(`${label}: the unit is at most 12 characters`);
    out.unit = str(raw.unit);
  }
  if (str(raw.hint)) {
    if (str(raw.hint).length > 160) return bad(`${label}: the hint is at most 160 characters`);
    out.hint = str(raw.hint);
  }
  if (kind === "measure") {
    const b = parseBound(raw.bound, label);
    if (!b.ok) return b;
    out.bound = b.value;
  }
  if (kind === "choice") {
    const options = Array.isArray(raw.options) ? [...new Set(raw.options.map(str).filter(Boolean))] : [];
    if (options.length < 2 || options.length > 12 || options.some((o) => o.length > 40)) return bad(`${label}: give 2 to 12 choices of at most 40 characters`);
    out.options = options;
  }
  return { ok: true, value: out };
}

function parseSection(raw: unknown, index: number): Parsed<TemplateSection> {
  const where = `Section ${index + 1}`;
  if (!isObj(raw)) return bad(`${where} is not readable`);
  const id = str(raw.id);
  const title = str(raw.title);
  if (!ID_RE.test(id)) return bad(`${where} has an unusable id`);
  if (!title || title.length > 120) return bad(`${where}: give it a title of at most 120 characters`);
  if (!Array.isArray(raw.items) || raw.items.length === 0) return bad(`${title}: add at least one item`);
  const out: TemplateSection = { id, title, items: [] };
  if (raw.repeat !== undefined && raw.repeat !== null) {
    const r = isObj(raw.repeat) ? raw.repeat : {};
    const label = str(r.label);
    const max = num(r.max);
    const min = num(r.min) ?? 1;
    const start = num(r.start) ?? min;
    if (!label || label.length > 40) return bad(`${title}: name what each row is`);
    if (max === undefined || !Number.isInteger(max) || max < 1 || max > LIMITS.rows) return bad(`${title}: at most ${LIMITS.rows} rows`);
    if (!Number.isInteger(min) || min < 0 || min > max) return bad(`${title}: the fewest rows cannot be more than the most`);
    if (!Number.isInteger(start) || start < 0 || start > max) return bad(`${title}: the starting rows cannot be more than the most`);
    out.repeat = { label, min, max, start };
  }
  for (const it of raw.items) {
    const p = parseItem(it, title);
    if (!p.ok) return p;
    if (out.repeat) delete p.value.per;
    out.items.push(p.value);
  }
  if (Array.isArray(raw.rules) && raw.rules.length > 0) {
    if (!out.repeat) return bad(`${title}: a mean rule needs repeating rows`);
    const rules: SectionRule[] = [];
    for (const r of raw.rules) {
      if (!isObj(r) || r.kind !== "mean_within") return bad(`${title}: unknown rule`);
      const pct = num(r.pct);
      if (pct === undefined || pct < 0 || pct > 100) return bad(`${title}: the mean limit is between 0 and 100 %`);
      rules.push({ kind: "mean_within", item: str(r.item), nominalFrom: str(r.nominalFrom), pct });
    }
    out.rules = rules;
  }
  return { ok: true, value: out };
}

/** A `...From` reference must name a number or measured item in the same repeating section, or a check-level one. */
function referenceProblem(sections: TemplateSection[]): string | null {
  const numeric = (i: TemplateItem) => i.kind === "number" || i.kind === "measure";
  const checkLevel = new Set(sections.filter((s) => !s.repeat).flatMap((s) => s.items.filter((i) => numeric(i) && i.per !== "subject").map((i) => i.id)));
  for (const s of sections) {
    const local = new Set(s.repeat ? s.items.filter(numeric).map((i) => i.id) : []);
    const ok = (ref: string) => local.has(ref) || checkLevel.has(ref);
    for (const i of s.items) {
      const b = i.bound;
      if (!b) continue;
      const refs = b.mode === "range" ? [b.minFrom, b.maxFrom] : [b.nominalFrom];
      for (const ref of refs) if (ref && !ok(ref)) return `${i.label}: the value it is compared with must be a number on the whole check or in the same table`;
    }
    for (const r of s.rules ?? []) {
      if (!local.has(r.item)) return `${s.title}: the mean rule must name a number in this table`;
      if (!ok(r.nominalFrom)) return `${s.title}: the mean rule needs a required value`;
    }
  }
  return null;
}

export function parseTemplateDef(raw: unknown): Parsed<TemplateDef> {
  if (!isObj(raw)) return bad("The template is empty");
  if (!Array.isArray(raw.sections) || raw.sections.length === 0) return bad("Add at least one section");
  if (raw.sections.length > LIMITS.sections) return bad(`At most ${LIMITS.sections} sections`);
  const sections: TemplateSection[] = [];
  for (const [i, s] of raw.sections.entries()) {
    const p = parseSection(s, i);
    if (!p.ok) return p;
    sections.push(p.value);
  }
  const items = sections.flatMap((s) => s.items);
  if (items.length > LIMITS.items) return bad(`At most ${LIMITS.items} items`);
  if (new Set(sections.map((s) => s.id)).size !== sections.length) return bad("Two sections share an id");
  if (new Set(items.map((i) => i.id)).size !== items.length) return bad("Two items share an id");
  const ref = referenceProblem(sections);
  if (ref) return bad(ref);
  const signoffs: SignoffRole[] = [];
  for (const r of Array.isArray(raw.signoffs) ? raw.signoffs : []) {
    if (!isObj(r)) return bad("A sign-off role is not readable");
    const id = str(r.id);
    const label = str(r.label);
    if (!ID_RE.test(id) || !label || label.length > 80) return bad("Every sign-off role needs a name");
    signoffs.push(r.external === true ? { id, label, external: true } : { id, label });
  }
  if (signoffs.length > LIMITS.signoffs) return bad(`At most ${LIMITS.signoffs} sign-off roles`);
  if (new Set(signoffs.map((r) => r.id)).size !== signoffs.length) return bad("Two sign-off roles share an id");
  return { ok: true, value: { sections, signoffs } };
}

/** An id from a label, unique among `taken`. */
export function slugId(label: string, taken: ReadonlySet<string>): string {
  const base = label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 34) || "item";
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}_${n}`;
  return id;
}

export const itemCount = (def: TemplateDef | null | undefined): number => (def?.sections ?? []).reduce((n, s) => n + s.items.length, 0);
export const needsSubject = (def: TemplateDef): boolean => def.sections.some((s) => s.items.some((i) => isPerSubject(s, i)));
