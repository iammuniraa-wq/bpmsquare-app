import { TRANSFORMS, type FieldRule, type KeepRule, type ModelField, type ObjectDef, type Proposal, type ProposalItem, type TransformId } from "../contract";

// The AI's answer becomes a proposal only after every name in it is found in the file, in our fields or in the entity read from D365.
// Anything else is dropped. Approved items become ordinary field rules.

export type ProposalInput = {
  def: ObjectDef;
  /** D365 name our field writes; null when it writes none. */
  targetName: (field: string) => string | null;
  model: ModelField[] | null;
  columns: readonly string[];
  empty: readonly string[];
  /** Columns a field rule already reads: not listed as left over when the AI says nothing about them. */
  mapped?: readonly string[];
};

type Raw = Record<string, unknown>;
const s = (v: unknown, max = 200): string => (typeof v === "string" ? v.trim().slice(0, max) : "");
const arr = (v: unknown): Raw[] => (Array.isArray(v) ? v.filter((x): x is Raw => !!x && typeof x === "object") : []);
const MAX_ALSO = 4;

function transformOf(v: unknown): TransformId | null {
  const t = s(v, 30);
  return (TRANSFORMS as readonly string[]).includes(t) ? (t as TransformId) : null;
}
function paramOf(t: TransformId | null, v: unknown): string | null {
  const p = s(v, 10);
  if (t === "phone") return /^\d{1,4}$/.test(p) ? p : null;
  if (t === "postcode") return /^\d{1,2}$/.test(p) ? p : "5";
  return null;
}

export function toProposal(answer: unknown, input: ProposalInput, now: string): Proposal {
  const a = (answer && typeof answer === "object" ? answer : {}) as Raw;
  const col = new Map(input.columns.map((c) => [c.toUpperCase(), c]));
  const findCol = (v: unknown): string | null => col.get(s(v, 200).toUpperCase()) ?? null;
  const ours = new Map(input.def.fields.map((f) => [f.id, f]));
  const oursByName = new Map<string, string>();
  for (const f of input.def.fields) {
    const n = input.targetName(f.id);
    if (n) oursByName.set(n.toUpperCase(), f.id);
  }
  const model = new Map((input.model ?? []).map((m) => [m.name.toUpperCase(), m]));

  const items: ProposalItem[] = [];
  const targets = new Set<string>();
  const used = new Set<string>();
  let n = 0;

  for (const r of arr(a.assignments)) {
    const source = findCol(r.source);
    if (!source) continue;
    const raw = s(r.target, 80);
    let field: string | null = null;
    let label = "";
    let target: string | null = null;
    if (raw.startsWith("our:") && ours.has(raw.slice(4))) {
      field = raw.slice(4);
    } else {
      const name = raw.replace(/^d365:/, "").toUpperCase();
      const own = oursByName.get(name);
      if (own) field = own;
      else if (model.has(name)) {
        const m = model.get(name) as ModelField;
        field = `x:${m.name}`;
        label = m.label;
        target = m.name;
      }
    }
    if (!field || targets.has(field)) continue;
    if (!target) label = ours.get(field)?.label ?? field;
    targets.add(field);
    const transform = transformOf(r.transform);
    const also = arr(r.also).flatMap((x) => {
      const src = findCol(x.source);
      if (!src) return [];
      const t = transformOf(x.transform);
      return [{ source: src, transform: t, param: paramOf(t, x.param) }];
    }).slice(0, MAX_ALSO);
    used.add(source);
    for (const x of also) used.add(x.source);
    items.push({
      id: `a${++n}`, kind: "assign", field, label, target, source, transform, param: paramOf(transform, r.param), also,
      confidence: r.confidence === "sure" && !transform && !also.length ? "sure" : "check", why: s(r.why), status: "open",
    });
  }

  const REASONS = ["system", "built", "not_a_field", "defaults", "no_match"] as const;
  for (const r of arr(a.skipped)) {
    const source = findCol(r.source);
    if (!source || used.has(source)) continue;
    used.add(source);
    const reason = (REASONS as readonly string[]).includes(s(r.reason, 20)) ? (s(r.reason, 20) as (typeof REASONS)[number]) : "no_match";
    items.push({ id: `s${++n}`, kind: "skip", source, reason, why: s(r.why), confidence: reason === "no_match" || reason === "not_a_field" ? "check" : "sure", status: "open" });
  }

  const empty = new Set(input.empty.map((c) => c.toUpperCase()));
  const mapped = new Set((input.mapped ?? []).map((c) => c.toUpperCase()));
  for (const c of input.columns) {
    if (used.has(c) || empty.has(c.toUpperCase()) || mapped.has(c.toUpperCase())) continue;
    items.push({ id: `s${++n}`, kind: "skip", source: c, reason: "no_match", why: "No proposal for this column.", confidence: "check", status: "open" });
  }

  const k = arr(a.keep)[0];
  const keepCol = k ? findCol(k.column) : null;
  const values = k && Array.isArray(k.values) ? k.values.map((v) => s(v, 80)).filter(Boolean).slice(0, 20) : [];
  if (k && keepCol && values.length) {
    items.push({ id: "k1", kind: "keep", rule: { column: keepCol, match: k.match === "starts_with" ? "starts_with" : "equals", values }, why: s(k.why), confidence: "check", status: "open" });
  }

  return { created_at: now, columns: input.columns.length, empty: [...input.empty], items, note: s(a.note, 400) || null };
}

/** The field rules the approved assignments give, for the object's save path. */
export function rulesFrom(def: ObjectDef, items: readonly ProposalItem[]): FieldRule[] {
  const out: FieldRule[] = [];
  for (const i of items) {
    if (i.kind !== "assign") continue;
    const own = def.fields.find((f) => f.id === i.field);
    const rule: FieldRule = { field: i.field, source: i.source, rule: own?.list ? "map" : "as_is" };
    if (i.transform) rule.transform = i.transform;
    if (i.param) rule.param = i.param;
    if (i.also.length) rule.also = i.also;
    if (!own) { rule.target = i.target; rule.label = i.label.slice(0, 60); }
    out.push(rule);
  }
  return out;
}

export const keepFrom = (items: readonly ProposalItem[]): KeepRule | null => {
  const k = items.find((i) => i.kind === "keep");
  return k && k.kind === "keep" ? k.rule : null;
};
