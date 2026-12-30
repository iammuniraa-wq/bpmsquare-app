import { translateAccounts, type AccountMap } from "./accountMap";
import { fieldIn } from "./leaveOut";
import type { ModelField, Scalar } from "../contract";
import type { Effect } from "./cardTypes";
import { keyText, type Row } from "./compare";
import { maskValue, isMasked } from "./mask";
import type { EntityField, EntityRule, Scope, SourceKind, StepDef } from "./types";

// The plan of an item: the records it will have in one target company, after sources and decisions (section 5.5 of docs/design/migration-2050.md).
// Pure and recomputed on every request. Undoing a decision is deleting it; there is no reverse logic.

export type EntityStep = Extract<StepDef, { kind: "entity" }>;

/** What was read or placed for one item. */
export type ItemEvidence = {
  /** The source company's records. null = not read yet. */
  source: Row[] | null;
  /** A count when the rows are not held (an object item). */
  sourceCount: number | null;
  /** Rows the AI read from the document; give them only after the confirm card is answered. */
  doc: Row[];
  /** Rows of a file placed on this item. */
  file: Row[];
  /** A person placed that file on this item in this project: it counts as a decision, no card is asked. */
  fileByUser: boolean;
  /** A person pressed which input to use. */
  inputSet?: boolean;
  /** The definition's prefill rows for the given answers. Used only after an `adopt` with source `standard`. */
  standard: Row[];
  /** What each target company holds now, keyed by company code. null = not read. */
  there: Record<string, Row[] | null>;
  /** The reading job tried the list: true answered, false no list, null not tried. */
  listFound: boolean | null;
  /** D365's line when the list was not given. */
  listMessage?: string | null;
  /** The proof of a first write. */
  proof: boolean | null;
  /** The field list read from D365. */
  model: ModelField[] | null;
  /** Whether the entity carries dataAreaId, from the same reading. */
  hasDataAreaId: boolean | null;
  /** Some of the source records of an object item, read only while its split question is open, to find the fields that tell the new companies apart. */
  sample?: Row[] | null;
};

export const emptyEvidence = (): ItemEvidence => ({ source: null, sourceCount: null, doc: [], file: [], fileByUser: false, standard: [], there: {}, listFound: null, proof: null, model: null, hasDataAreaId: null });

/** `waits`: the records an answer keeps depend on another item that is not read yet. */
export type ProblemKind = "empty" | "type" | "long" | "duplicate" | "per_company" | "ref" | "unmapped" | "account" | "waits";
export type PlanProblem = { key: string; field: string; label: string; kind: ProblemKind; message: string; value: string; item?: string };
export type Plan = {
  rows: Row[];
  /** null = no rows from any source, or two sources that disagree (see `disagree`). */
  source: SourceKind | null;
  /** Sources that have rows, in the fill order. */
  sources: { kind: SourceKind; rows: number }[];
  /** Two sources have different rows and nobody chose: the item waits for a `disagree` card. */
  disagree: SourceKind[] | null;
  problems: PlanProblem[];
  /** Records left out as finished (or because their owner was), and finished ones kept for the money on them. */
  leftOut?: number;
  keptForBalance?: number;
};

export type PlanInput = {
  /** "module:step" */
  item: string;
  step: EntityStep;
  fields: readonly EntityField[];
  scope: Scope;
  /** The target company the plan is for. */
  company: string;
  /** The company the records come from (a copy or a split); null in a fresh set-up. */
  sourceCompany: string | null;
  evidence: ItemEvidence;
  /** The effects of every decision, in the order they were made. */
  effects: readonly Effect[];
  /** Values that exist in another item ("module:step"), by the field that holds them: for the `refs` check. null = not known (not read, or an object). */
  known?: (item: string, field: string | null) => Set<string> | null;
  /** The keys another item names, for a rule that keeps only those: null while that item is not read (its records are not known yet). */
  named?: (item: string, field: string | null) => Set<string> | null;
  /** The item this one follows and every item that one follows in turn ("module:step"): a decision on any of them reaches these records. */
  chain?: readonly string[];
  /** Ids (lower case) that still carry money. */
  money?: ReadonlySet<string>;
  /** The project's account map; null: account fields are copied as they are. A map with no usable line translates nothing, so every account asks. */
  accountMap?: AccountMap | null;
  /** The module's answers, as `offReason` takes them. Absent: every answer is still open. */
  answer?: (key: string) => string | null;
  /** An item this one follows keeps only some of its records by an answer: the follows filter runs as after a skip there. */
  chainFiltered?: boolean;
};

/** The rules of an item that apply to the module's answers now. A rule marked `unanswered` applies while its question is still open, so a held field is
 *  never sent before somebody answered. */
export function activeRules(step: EntityStep, answer: ((key: string) => string | null) | undefined): EntityRule[] {
  return (step.entity.rules ?? []).filter((r) => {
    const v = answer?.(r.question) ?? null;
    return v === null ? !!r.unanswered : r.is.includes(v);
  });
}

const text = (v: Scalar | undefined): string => (v === null || v === undefined ? "" : String(v).trim());
const lower = (v: Scalar | undefined): string => text(v).toLowerCase();
const SYSTEM = (name: string): boolean => name.startsWith("@") || name.toLowerCase() === "dataareaid";

export function keysOfStep(step: EntityStep, fields: readonly EntityField[]): string[] {
  const k = fields.filter((f) => f.key).map((f) => f.name);
  if (k.length) return k;
  return step.entity.keys ?? [];
}

/** The old value cut at the last word before the limit; a single long word is cut hard. */
export function cutAtWord(value: string, max: number): string {
  if (value.length <= max) return value;
  const head = value.slice(0, max);
  const at = head.lastIndexOf(" ");
  return (at > 0 ? head.slice(0, at) : head).trimEnd();
}

const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The value with the source company's code replaced by the target's, when the code is the whole value's start or a whole word of it; null when it does not name the source company. */
export function retarget(value: string, sourceCode: string, targetCode: string): string | null {
  if (!sourceCode) return null;
  const re = new RegExp(`(^${esc(sourceCode)})|((?<![A-Za-z0-9])${esc(sourceCode)}(?![A-Za-z0-9]))`, "gi");
  return re.test(value) ? value.replace(re, targetCode) : null;
}

const sameValue = (a: Scalar | undefined, b: Scalar | undefined): boolean => {
  const x = text(a), y = text(b);
  if (x.toLowerCase() === y.toLowerCase()) return true;
  return x !== "" && y !== "" && Number.isFinite(Number(x)) && Number.isFinite(Number(y)) && Number(x) === Number(y);
};

/** Two row sets say the same when they hold the same keys and the fields both fill are equal. */
function sameRows(a: readonly Row[], b: readonly Row[], keys: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const by = new Map(b.map((r) => [keys.map((k) => lower(r[k])).join("|"), r] as const));
  return a.every((r) => {
    const o = by.get(keys.map((k) => lower(r[k])).join("|"));
    if (!o) return false;
    return Object.keys(r).every((f) => !(f in o) || text(r[f]) === "" || text(o[f]) === "" || sameValue(r[f], o[f]));
  });
}

const forItem = (effects: readonly Effect[], item: string): Effect[] => effects.filter((e) => ("item" in e && e.item === item) || (e.do === "adopt" && e.items.includes(item)));

/** The sources that hold rows, in the fixed fill order: d365, doc, file, standard (standard only once adopted). */
export function sourcesOf(i: Pick<PlanInput, "item" | "evidence" | "effects">): { kind: SourceKind; rows: Row[] }[] {
  const ev = i.evidence;
  const adopted = forItem(i.effects, i.item).some((e) => e.do === "adopt" && e.source === "standard");
  const all: { kind: SourceKind; rows: Row[] }[] = [
    { kind: "d365", rows: ev.source ?? [] }, { kind: "doc", rows: ev.doc }, { kind: "file", rows: ev.file }, { kind: "standard", rows: adopted ? ev.standard : [] },
  ];
  return all.filter((s) => s.rows.length > 0);
}

function pickSource(i: PlanInput, keys: readonly string[]): { source: SourceKind | null; rows: Row[]; sources: { kind: SourceKind; rows: number }[]; disagree: SourceKind[] | null } {
  const have = sourcesOf(i);
  const sources = have.map((s) => ({ kind: s.kind, rows: s.rows.length }));
  if (!have.length) return { source: null, rows: [], sources, disagree: null };
  const chosen = forItem(i.effects, i.item).flatMap((e) => (e.do === "adopt" && e.source !== "standard" ? [e.source] : []));
  const pickedKind = chosen.length ? chosen[chosen.length - 1] : null;
  const decided = pickedKind ? have.find((s) => s.kind === pickedKind) : undefined;
  if (decided && have.length > 1) return { source: decided.kind, rows: decided.rows, sources, disagree: null };
  const placed = have.find((s) => s.kind === "file");
  // A file that disagrees with what was read from the system is asked about once, unless a person already pressed File or Link.
  const read = have.some((s) => s.kind === "d365");
  if (i.evidence.fileByUser && placed && (i.evidence.inputSet || !read)) return { source: "file", rows: placed.rows, sources, disagree: null };
  const [first, ...rest] = have;
  const differing = rest.filter((s) => !sameRows(first.rows, s.rows, keys));
  if (differing.length) return { source: null, rows: [], sources, disagree: have.map((s) => s.kind) };
  return { source: first.kind, rows: first.rows, sources, disagree: null };
}

function toTarget(row: Row, i: PlanInput, writable: Set<string> | null, dropped: (field: string) => boolean = () => false): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(row)) {
    if (SYSTEM(k)) continue;
    if (writable && !writable.has(k)) continue;
    if (dropped(k)) continue;
    out[k] = v;
  }
  if (i.scope === "co") out.dataAreaId = i.company;
  else if (typeof i.scope === "object") out[i.scope.companyField] = i.company;
  return out;
}

function checkRows(fields: readonly EntityField[], rows: readonly Row[], keys: readonly string[], skip: ReadonlySet<string>): PlanProblem[] {
  const out: PlanProblem[] = [];
  const seen = new Map<string, number>();
  rows.forEach((r, n) => {
    const key = keyText(r, keys) || `row ${n + 1}`;
    for (const f of fields) {
      if (skip.has(f.name)) continue;
      const v = r[f.name];
      const t = text(v);
      if (t === "") {
        if (f.required) out.push({ key, field: f.name, label: f.label, kind: "empty", message: `${f.label} is empty`, value: "" });
        continue;
      }
      if (f.type === "number" && !Number.isFinite(Number(t))) out.push({ key, field: f.name, label: f.label, kind: "type", message: `${f.label}: "${t}" is not a number`, value: t });
      else if (f.type === "date" && Number.isNaN(Date.parse(t))) out.push({ key, field: f.name, label: f.label, kind: "type", message: `${f.label}: "${t}" is not a date`, value: t });
      else if (f.type === "text" && f.max && t.length > f.max) out.push({ key, field: f.name, label: f.label, kind: "long", message: `${f.label} is ${t.length} characters; D365 takes ${f.max}`, value: t });
    }
    if (keys.length) {
      const k = keys.map((c) => lower(r[c])).join("|");
      if (k.replace(/\|/g, "")) {
        if (seen.has(k)) out.push({ key, field: keys[0], label: keys[0], kind: "duplicate", message: "the same key appears twice", value: key });
        else seen.set(k, n);
      }
    }
  });
  return out;
}

/** The records an item will have in `company`, and why it cannot go yet when it cannot. */
export function planOf(i: PlanInput): Plan {
  const keys = keysOfStep(i.step, i.fields);
  const writable = i.evidence.model ? new Set(i.fields.map((f) => f.name).concat(typeof i.scope === "object" ? [i.scope.companyField] : [])) : null;
  const picked = pickSource(i, keys);
  if (!picked.source) return { rows: [], source: null, sources: picked.sources, disagree: picked.disagree, problems: [] };

  const rules = activeRules(i.step, i.answer);
  const notCopied = [...(i.step.entity.notCopied ?? []), ...rules.flatMap((r) => r.notCopied ?? [])].map((p) => new RegExp(p));
  const dropped = (k: string): boolean => !keys.includes(k) && notCopied.some((re) => re.test(k));
  let rows: Row[] = picked.rows.map((r) => toTarget(r, i, writable, dropped));
  let lastBy: { field: string; map: Record<string, string[]> } | null = null;
  if (i.step.entity.shape === "one") {
    const own = i.sourceCompany && typeof i.scope === "object" ? picked.rows.findIndex((r) => lower(r[(i.scope as { companyField: string }).companyField]) === i.sourceCompany!.toLowerCase()) : 0;
    rows = rows.slice(Math.max(own, 0), Math.max(own, 0) + 1);
  }

  const given = new Set<string>();
  const keyOf = (r: Row): string => keyText(r, keys).toLowerCase();
  // A split reads the value from the record as the source company has it: the field that tells the companies apart need not be one D365 takes back.
  const raw = new Map(picked.rows.map((r) => [keyOf(r), r]));
  const valueOf = (r: Row, field: string): string => text((raw.get(keyOf(r)) ?? r)[field]);
  for (const e of forItem(i.effects, i.item)) {
    if (e.do === "skip") {
      const gone = new Set(e.keys.map((k) => k.toLowerCase()));
      if (e.later) {
        const seen = new Set<string>();
        rows = rows.filter((r) => { const k = keyOf(r); if (!gone.has(k)) return true; if (seen.has(k)) return false; seen.add(k); return true; });
      } else rows = rows.filter((r) => !gone.has(keyOf(r)));
    } else if (e.do === "set") {
      const which = e.keys === "all" ? null : new Set(e.keys.map((k) => k.toLowerCase()));
      rows = rows.map((r) => {
        if (which && !which.has(keyOf(r))) return r;
        const v = typeof e.value === "string" ? e.value : cutAtWord(text(r[e.field]), e.value.cut);
        given.add(`${keyOf(r)}|${e.field}`);
        return { ...r, [e.field]: v };
      });
    } else if (e.do === "add") {
      const want = new Set(e.keys.map((k) => k.toLowerCase()));
      const have = new Set(rows.map(keyOf));
      const more = (i.evidence.source ?? []).map((r) => toTarget(r, i, writable, dropped)).filter((r) => want.has(keyOf(r)) && !have.has(keyOf(r)));
      rows = [...rows, ...more];
    } else if (e.do === "assign") {
      const by = e.by;
      lastBy = by === "all" ? null : by;
      // A value that no company takes stays in the plan with a question; it is never dropped silently.
      if (by !== "all") rows = rows.filter((r) => { const to = by.map[valueOf(r, by.field)] ?? []; return !to.length || to.some((c) => c.toLowerCase() === i.company.toLowerCase()); });
    }
  }

  let leftOut = 0;
  let keptForBalance = 0;
  const leave = forItem(i.effects, i.item).flatMap((e) => (e.do === "leaveOut" ? [e] : [])).pop();
  const rule = i.step.entity.leaveOut;
  if (leave && rule) {
    const keep = new Set((leave.keep ?? []).map((k) => k.toLowerCase()));
    rows = rows.filter((r) => {
      const k = keyOf(r);
      if (!fieldIn(raw.get(k) ?? r, rule.field, leave.values) || keep.has(k)) return true;
      if (i.money?.has(k)) { keptForBalance += 1; return true; }
      leftOut += 1;
      return false;
    });
  }

  const problems: PlanProblem[] = [];
  // Only the records another item names. Not read yet means not known: no record goes, never all of them.
  const named = rules.flatMap((r) => r.onlyNamedBy ?? []);
  if (named.length) {
    const sets = named.map((n) => ({ n, values: (i.named ?? i.known)?.(n.item, n.field) ?? null }));
    const waiting = sets.filter((x) => !x.values);
    const before = rows.length;
    if (waiting.length) {
      rows = [];
      for (const w of waiting) problems.push({ key: "", field: w.n.field, label: w.n.field, kind: "waits", message: `Waits for ${w.n.item} to be read`, value: "", item: w.n.item });
    } else {
      const keep = new Set(sets.flatMap((x) => [...(x.values ?? [])].map((v) => v.toLowerCase())));
      const last = keys[keys.length - 1];
      rows = rows.filter((r) => keep.has(last ? lower(r[last]) : keyOf(r)));
    }
    leftOut += before - rows.length;
  }

  // Only after a decision about the item they belong to: without one, a record whose owner is missing is a fault to show, not one to leave out.
  const follows = i.step.entity.follows;
  const chain = new Set(i.chain ?? (follows ? [follows.item] : []));
  const ownerLeftOut = !!follows && i.effects.some((e) => e.do === "leaveOut" && chain.has(e.item));
  if (follows && (ownerLeftOut || i.chainFiltered || i.effects.some((e) => (e.do === "assign" && chain.has(e.item) && e.by !== "all") || (e.do === "skip" && chain.has(e.item) && !e.later)))) {
    const owners = i.known?.(follows.item, null);
    if (owners) {
      const here = new Set([...owners].map((v) => v.toLowerCase()));
      // A record that names no owner belongs to none of them, so it goes to every company.
      const before = rows.length;
      rows = rows.filter((r) => { const v = lower(r[follows.field]); return v === "" || here.has(v); });
      if (ownerLeftOut || i.chainFiltered) leftOut += before - rows.length;
    }
  }

  const accounts = i.step.entity.accounts;
  if (accounts && i.accountMap) {
    const t = translateAccounts(rows, accounts, i.accountMap, (r, field) => given.has(`${keyOf(r)}|${field}`));
    for (const m of t.misses) {
      const label = i.fields.find((f) => f.name === m.field)?.label ?? m.field;
      const where = m.group ? ` for ${m.group}` : "";
      problems.push({
        key: keyText(rows[m.row], keys), field: m.field, label, kind: "account", value: m.group ? `${m.value} (${m.group})` : m.value,
        message: m.conflict ? `${label} ${m.value} has two new accounts${where}: ${m.conflict.join(", ")}` : `${label} ${m.value} has no new account${where}`,
      });
    }
    rows = t.rows;
  }
  if (lastBy) {
    const by = lastBy;
    for (const r of rows) if (!(by.map[valueOf(r, by.field)] ?? []).length) problems.push({ key: keyText(r, keys), field: by.field, label: by.field, kind: "unmapped", message: `${valueOf(r, by.field)} belongs to no company`, value: valueOf(r, by.field) });
  }
  const targetHas = (field: string, v: string): boolean => {
    const ref = (i.step.entity.refs ?? []).find((x) => x.field === field);
    const known = ref ? i.known?.(ref.item, ref.match ?? null) : null;
    return !!known && [...known].some((x) => x.toLowerCase() === v.toLowerCase());
  };
  for (const field of i.step.entity.perCompany ?? []) {
    rows = rows.map((r) => {
      const v = text(r[field]);
      if (v === "" || given.has(`${keyOf(r)}|${field}`) || !i.sourceCompany) return r;
      const t = retarget(v, i.sourceCompany, i.company);
      // A code that does not name the old company is kept when the new company has that very code.
      if (t === null && targetHas(field, v)) return r;
      if (t === null) {
        problems.push({ key: keyText(r, keys), field, label: field, kind: "per_company", message: `${field} needs a value for ${i.company}`, value: v });
        return r;
      }
      return { ...r, [field]: t };
    });
  }

  const skip = new Set<string>(typeof i.scope === "object" ? [i.scope.companyField] : []);
  problems.push(...checkRows(i.fields, rows, keys, skip));

  for (const ref of i.step.entity.refs ?? []) {
    const known = i.known?.(ref.item, ref.match ?? null);
    if (!known) continue;
    const lowerKnown = new Set([...known].map((v) => v.toLowerCase()));
    for (const r of rows) {
      const v = text(r[ref.field]);
      if (v && !lowerKnown.has(v.toLowerCase())) problems.push({ key: keyText(r, keys), field: ref.field, label: ref.field, kind: "ref", message: `${ref.field} "${v}" is not in the plan`, value: v, item: ref.item });
    }
  }
  // A masked value leaves the plan only as its last characters, in the value and in the words that name it.
  const shown = problems.map((p) => {
    if (!p.value || !isMasked(i.step, p.field)) return p;
    const m = maskValue(p.value);
    return { ...p, value: m, message: p.message.split(p.value).join(m) };
  });
  return { rows, source: picked.source, sources: picked.sources, disagree: null, problems: shown, ...(leftOut ? { leftOut } : {}), ...(keptForBalance ? { keptForBalance } : {}) };
}

/** The fields compared against the target: every field the plan fills, except the per-company ones and the company itself. */
export function compareFields(step: EntityStep, fields: readonly EntityField[], rows: readonly Row[]): string[] {
  const skip = new Set([...(step.entity.perCompany ?? []), "dataAreaId", ...(typeof step.entity.scope === "object" ? [step.entity.scope.companyField] : [])].map((s) => s.toLowerCase()));
  const filled = new Set(rows.flatMap((r) => Object.keys(r).filter((k) => text(r[k]) !== "")));
  return fields.map((f) => f.name).filter((n) => filled.has(n) && !skip.has(n.toLowerCase()));
}

/** What the user decided about whose values win for a record the target already has. Absent = keep what D365 has. */
export function keepOf(effects: readonly Effect[], item: string, company: string): "d365" | "plan" {
  const last = [...effects].reverse().find((e) => e.do === "keep" && e.item === item && e.company === company);
  return last && last.do === "keep" ? last.side : "d365";
}
