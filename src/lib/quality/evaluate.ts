import { isPerSubject, isRequired } from "./template";
import type { Answer, Bound, CheckOutcome, CheckResult, TemplateDef, TemplateItem, TemplateSection } from "./types";

// What a filled check comes to. Pure: the screen colours a field with it and the submit route decides pass or fail with the same code.
// There is no override: a failed piece is corrected and checked again, or an NCR decides it.

export type Missing = { itemId: string; label: string; subjectId?: string; row?: number };
export type Failure = { itemId: string; label: string; subjectId?: string; sectionId?: string; row?: number; why: string };
export type Evaluation = {
  complete: boolean;
  missing: Missing[];
  failures: Failure[];
  perSubject: Record<string, "pass" | "fail">;
  outcome: CheckOutcome;
};

export const photoKey = (itemId: string, subjectId?: string | null, row?: number | null): string => `${itemId}|${subjectId ?? ""}|${row ?? ""}`;

export const numberOf = (a: Answer | undefined): number | null => {
  const v = a?.v;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
};
const emptyAnswer = (a: Answer | undefined): boolean => a === undefined || a.v === null || a.v === "";
const round = (n: number): number => Math.round(n * 1e6) / 1e6;

/** The range a value must be inside, or null while the value it is taken from is not entered. */
export function resolveBound(b: Bound, lookup: (itemId: string) => number | null): { min: number | null; max: number | null } | null {
  if (b.mode === "range") {
    const min = b.minFrom ? lookup(b.minFrom) : b.min ?? null;
    const max = b.maxFrom ? lookup(b.maxFrom) : b.max ?? null;
    if ((b.minFrom && min === null) || (b.maxFrom && max === null)) return null;
    return { min, max };
  }
  const nominal = b.nominal ?? (b.nominalFrom ? lookup(b.nominalFrom) : null);
  if (nominal === null || nominal === undefined) return null;
  const tol = b.tolKind === "pct" ? (Math.abs(nominal) * b.tol) / 100 : b.tol;
  return { min: round(nominal - tol), max: round(nominal + tol) };
}

export const rangeText = (r: { min: number | null; max: number | null } | null, unit?: string): string => {
  if (!r) return "";
  const u = unit ? ` ${unit}` : "";
  const f = (n: number) => String(Math.round(n * 100) / 100);
  if (r.min !== null && r.max !== null) return `${f(r.min)} to ${f(r.max)}${u}`;
  if (r.min !== null) return `at least ${f(r.min)}${u}`;
  return r.max !== null ? `at most ${f(r.max)}${u}` : "";
};

/** Every answer of a row (or of the whole check) is looked at first, then the check-level answers. */
export function lookupIn(result: CheckResult, row?: Record<string, Answer>): (itemId: string) => number | null {
  return (id) => numberOf(row?.[id]) ?? numberOf(result.check?.[id]);
}

const rowEmpty = (row: Record<string, Answer> | undefined, section: TemplateSection, hasPhoto: (itemId: string) => boolean): boolean =>
  section.items.every((i) => emptyAnswer(row?.[i.id]) && !hasPhoto(i.id));

type Judged = { missing?: true; fail?: string };

function judge(item: TemplateItem, a: Answer | undefined, lookup: (id: string) => number | null, hasPhoto: boolean): Judged {
  const required = isRequired(item);
  if (item.kind === "photo") return required && !hasPhoto ? { missing: true } : {};
  if (item.kind === "ok") {
    if (emptyAnswer(a)) return required ? { missing: true } : {};
    if (a!.v !== "nok") return {};
    if ((a!.note ?? "").trim().length < 3 && !hasPhoto) return { missing: true };
    return { fail: "Not OK" };
  }
  if (item.kind === "measure") {
    const v = numberOf(a);
    if (v === null) return required ? { missing: true } : {};
    const range = item.bound ? resolveBound(item.bound, lookup) : null;
    if (!range) return { missing: true };
    const unit = item.unit ? ` ${item.unit}` : "";
    if ((range.min !== null && v < range.min) || (range.max !== null && v > range.max)) return { fail: `${v}${unit}, allowed ${rangeText(range, item.unit)}` };
    return {};
  }
  return required && emptyAnswer(a) ? { missing: true } : {};
}

/** Mean variation from the required value over the rows that have both, in percent; null with no such row. */
export function meanVariation(rows: readonly Record<string, Answer>[], itemId: string, nominalFrom: string, result: CheckResult): number | null {
  const parts: number[] = [];
  for (const row of rows) {
    const v = numberOf(row[itemId]);
    const nominal = lookupIn(result, row)(nominalFrom);
    if (v !== null && nominal !== null && nominal !== 0) parts.push(((v - nominal) / nominal) * 100);
  }
  return parts.length ? parts.reduce((s, x) => s + x, 0) / parts.length : null;
}

export function evaluateCheck(def: TemplateDef, result: CheckResult, subjectIds: string[], photoKeys: Set<string>, comment: string | null): Evaluation {
  const missing: Missing[] = [];
  const failures: Failure[] = [];
  let noted = !!comment?.trim();

  const take = (j: Judged, at: { itemId: string; label: string; subjectId?: string; sectionId?: string; row?: number }, a: Answer | undefined) => {
    if (a?.note?.trim()) noted = true;
    if (j.missing) missing.push({ itemId: at.itemId, label: at.label, subjectId: at.subjectId, row: at.row });
    else if (j.fail) failures.push({ ...at, why: j.fail });
  };

  for (const s of def.sections) {
    if (s.repeat) {
      const all = result.rows?.[s.id] ?? [];
      const kept = all.map((row, i) => ({ row, i })).filter(({ row, i }) => !rowEmpty(row, s, (id) => photoKeys.has(photoKey(id, null, i))));
      if (kept.length < s.repeat.min) missing.push({ itemId: s.id, label: `${s.title}: ${s.repeat.min} rows are needed` });
      for (const { row, i } of kept) {
        for (const item of s.items) {
          take(judge(item, row[item.id], lookupIn(result, row), photoKeys.has(photoKey(item.id, null, i))), { itemId: item.id, label: item.label, sectionId: s.id, row: i }, row[item.id]);
        }
      }
      for (const rule of s.rules ?? []) {
        const mean = meanVariation(kept.map((k) => k.row), rule.item, rule.nominalFrom, result);
        if (mean !== null && Math.abs(mean) > rule.pct + 1e-9) {
          failures.push({ itemId: rule.item, sectionId: s.id, label: `${s.title}: mean variation`, why: `${mean >= 0 ? "+" : ""}${mean.toFixed(1)} %, allowed ± ${rule.pct} %` });
        }
      }
      continue;
    }
    for (const item of s.items) {
      if (isPerSubject(s, item)) {
        for (const sid of subjectIds) {
          const a = result.subjects?.[sid]?.[item.id];
          take(judge(item, a, lookupIn(result), photoKeys.has(photoKey(item.id, sid, null))), { itemId: item.id, label: item.label, sectionId: s.id, subjectId: sid }, a);
        }
      } else {
        const a = result.check?.[item.id];
        take(judge(item, a, lookupIn(result), photoKeys.has(photoKey(item.id, null, null))), { itemId: item.id, label: item.label, sectionId: s.id }, a);
      }
    }
  }

  const everyone = failures.some((f) => !f.subjectId);
  const perSubject: Record<string, "pass" | "fail"> = {};
  for (const sid of subjectIds) perSubject[sid] = everyone || failures.some((f) => f.subjectId === sid) ? "fail" : "pass";
  return {
    complete: missing.length === 0,
    missing,
    failures,
    perSubject,
    outcome: failures.length ? "fail" : noted ? "pass_comments" : "pass",
  };
}

/** How many of a section's answers are in, for its header. */
export function sectionProgress(section: TemplateSection, result: CheckResult, subjectIds: string[], photoKeys: Set<string>): { answered: number; total: number } {
  let answered = 0;
  let total = 0;
  const count = (item: TemplateItem, a: Answer | undefined, key: string) => {
    total++;
    if (item.kind === "photo" ? photoKeys.has(key) : !emptyAnswer(a)) answered++;
  };
  if (section.repeat) {
    (result.rows?.[section.id] ?? []).forEach((row, i) => section.items.forEach((item) => { if (isRequired(item)) count(item, row[item.id], photoKey(item.id, null, i)); }));
  } else {
    for (const item of section.items) {
      if (isPerSubject(section, item)) for (const sid of subjectIds) count(item, result.subjects?.[sid]?.[item.id], photoKey(item.id, sid));
      else count(item, result.check?.[item.id], photoKey(item.id));
    }
  }
  return { answered, total };
}
