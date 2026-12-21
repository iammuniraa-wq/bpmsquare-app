import type { Scalar, SourceRow } from "../contract";
import { norm } from "./classify";
import type { Answer, AnswerSource, ModuleDef, Question } from "./types";

// An answer is only ever made together with where it came from: a section and a quote of the document, or a file and a column of the data.
// Nothing here produces an answer from a guess; the AI's answers are accepted only through docAnswers, which drops what has no citation.

const cleanText = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const same = (s: string): string => s.toLowerCase().replace(/[\s\u00a0]+/g, " ").replace(/[“”"']/g, "").trim();

/** How strong a source is; a weaker one never replaces a stronger one. A person's choice beats the document, the document beats what the data suggests. */
const RANK: Record<AnswerSource["kind"], number> = { user: 3, doc: 2, data: 1 };
export const mayReplace = (old: Pick<Answer, "source" | "value"> | undefined, next: Pick<Answer, "source" | "value">): boolean => {
  if (!old) return true;
  // A hint (no value) never takes the place of an answer.
  if (next.value === null && old.value !== null) return false;
  return old.value === null || RANK[next.source.kind] >= RANK[old.source.kind];
};

// ---- the requirements document ----------------------------------------------------------------------------------------------------------

export type DocRaw = { module?: unknown; key?: unknown; value?: unknown; section?: unknown; page?: unknown; quote?: unknown };
export type DocRead = { answers: (Answer & { module: string })[]; refused: { key: string; why: string }[] };

/** `text`: the whole text of the document when we hold it (Word); null for a PDF, which the AI reads itself. Then a quote cannot be checked here and is marked so. */
export function docAnswers(defs: readonly ModuleDef[], raw: unknown, file: string, text: string | null): DocRead {
  const list = (raw && typeof raw === "object" && Array.isArray((raw as { answers?: unknown }).answers) ? (raw as { answers: unknown[] }).answers : []) as DocRaw[];
  const haystack = text === null ? null : same(text);
  const answers: DocRead["answers"] = [];
  const refused: DocRead["refused"] = [];
  const seen = new Set<string>();
  for (const r of list) {
    if (!r || typeof r !== "object") continue;
    const module = cleanText(r.module, 10).toLowerCase();
    // The AI sometimes writes the key with its module in front ("ar.credit"); that is the same question.
    const written = cleanText(r.key, 40);
    const key = written.toLowerCase().startsWith(`${module}.`) ? written.slice(module.length + 1) : written;
    const def = defs.find((m) => m.id === module && m.available);
    const q: Question | undefined = def?.questions.find((x) => x.key === key);
    if (!def || !q) { refused.push({ key: written, why: "Not one of the questions" }); continue; }
    const id = `${module}:${key}`;
    if (seen.has(id)) continue;
    const value = q.options.find((o) => o.toLowerCase() === cleanText(r.value, 80).toLowerCase());
    const section = cleanText(r.section, 20);
    const quote = cleanText(r.quote, 300);
    if (!value) { refused.push({ key, why: "The answer is not one of the options" }); continue; }
    if (!section || !quote) { refused.push({ key, why: "No section or quote" }); continue; }
    if (haystack !== null && !haystack.includes(same(quote))) { refused.push({ key, why: "The quote is not in the document" }); continue; }
    const page = typeof r.page === "number" && Number.isInteger(r.page) && r.page > 0 && r.page < 5000 ? r.page : null;
    seen.add(id);
    answers.push({ module, key, value, source: { kind: "doc", file, section, page, quote, verified: haystack !== null } });
  }
  return { answers, refused };
}

// ---- the data -----------------------------------------------------------------------------------------------------------------------------

const filled = (v: Scalar | undefined): boolean => v !== null && v !== undefined && String(v).trim() !== "" && !(typeof v === "number" && v === 0) && !/^0+([.,]0+)?$/.test(String(v).trim());

/** What the rows of a data file say about the questions of its module. A rule that finds no column says nothing; a rule that finds one always cites it. */
export function dataEvidence(def: ModuleDef, step: string, file: string, columns: readonly string[], rows: readonly SourceRow[]): Answer[] {
  const out: Answer[] = [];
  for (const q of def.questions) {
    for (const rule of q.data ?? []) {
      if (rule.step !== step) continue;
      const want = new Set(rule.headings.map(norm));
      const column = columns.find((c) => want.has(norm(c)));
      if (!column || !rows.length) continue;
      if (rule.kind === "distinct") {
        const values = [...new Set(rows.map((r) => String(r[column] ?? "").trim()).filter(Boolean))];
        if (!values.length) continue;
        const shown = values.slice(0, 6).join(", ") + (values.length > 6 ? ` and ${values.length - 6} more` : "");
        const value = values.length > 1 ? rule.answer.many ?? null : rule.answer.one ?? null;
        out.push({ key: q.key, value, source: { kind: "data", file, column, note: `${values.length} ${values.length === 1 ? rule.noun.replace(/ies$/, "y").replace(/s$/, "") : rule.noun} seen: ${shown}` } });
      } else {
        const n = rows.filter((r) => filled(r[column])).length;
        const value = n > 0 ? rule.answer.some ?? null : rule.answer.none ?? null;
        out.push({ key: q.key, value, source: { kind: "data", file, column, note: n > 0 ? `${rule.noun} filled in ${n} of ${rows.length} rows` : `${rule.noun} are empty in all ${rows.length} rows` } });
      }
    }
  }
  return out;
}

/** The chip on an answer: "FRD 6.5", "From data: file, column", or "Not found". */
export function sourceChip(a: Pick<Answer, "source" | "value"> | undefined): { text: string; kind: "doc" | "data" | "user" | "none"; detail: string | null } {
  if (!a || !a.source) return { text: "Not found", kind: "none", detail: null };
  const s = a.source;
  if (s.kind === "doc") return { text: `FRD ${s.section}`, kind: "doc", detail: s.quote };
  if (s.kind === "data") return { text: `From data: ${s.file}, ${s.column}`, kind: a.value === null ? "none" : "data", detail: s.note };
  return { text: "Chosen here", kind: "user", detail: null };
}
