// Holding the model's answer to the database's shape (migration 0264). PURE. Nothing the model says is trusted: every field is validated
// and clamped to its CHECK length, an item without a kind, a title or a quote is dropped, a department must be one of the workspace's,
// and "checked" is only claimed for a quote found in text this server extracted itself.

import { ACTION_KINDS, BID_ASKS, type ActionKind, type BidAsk } from "../types";
import { READ_LIMITS } from "./limits";

export type ReadItem = {
  kind: ActionKind;
  title: string;
  detail: string | null;
  department: string | null;
  due_date: string | null;
  points: number | null;
  mandatory: boolean;
  source_page: number | null;
  source_quote: string;
  source_checked: boolean;
};

export type Reading = { doc_type: string | null; summary: string | null; ask_hint: BidAsk | null; items: ReadItem[] };

/** The text a quote is checked against (null = a PDF, whose text this server does not extract) and the PDF's page count if known. */
export type SourceInfo = { departments: string[]; text: string | null; pages: number | null };

/** A trimmed string of at most `max` characters, without control characters or a half of a surrogate pair, or null. */
export function clip(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  let s = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ").trim();
  if (s.length > max) s = s.slice(0, max).replace(/[\uD800-\uDBFF]$/, "").trimEnd();
  return s || null;
}

const oneLine = (value: unknown, max: number): string | null => clip(typeof value === "string" ? value.replace(/\s+/g, " ") : value, max);

export function validDate(value: unknown): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const t = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(t.getTime()) || t.toISOString().slice(0, 10) !== value) return null;
  const year = t.getUTCFullYear();
  return year >= 2000 && year <= 2100 ? value : null;
}

const collapse = (s: string) => s.replace(/\s+/g, " ").trim();

/** A very short quote is found almost anywhere, so it proves nothing. */
const MIN_CHECKED_QUOTE = 8;

export function quoteInText(quote: string, text: string | null): boolean {
  if (text === null) return false;
  const q = collapse(quote);
  return q.length >= MIN_CHECKED_QUOTE && collapse(text).includes(q);
}

function parseItem(raw: unknown, source: SourceInfo, departments: Map<string, string>): ReadItem | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const kind = ACTION_KINDS.find((k) => k === r.kind);
  // A requirement's title becomes tender_requirements.title when a person accepts it, which holds 200 characters.
  const title = oneLine(r.title, kind === "requirement" ? 200 : 300);
  const quote = clip(r.quote, 800);
  if (!kind || !title || !quote) return null;
  const points = typeof r.points === "number" && Number.isFinite(r.points) && r.points > 0 && r.points <= 1000 ? Math.round(r.points * 100) / 100 : null;
  const page = source.text === null && typeof r.page === "number" && Number.isInteger(r.page) && r.page >= 1 && r.page <= (source.pages ?? 100_000) ? r.page : null;
  const department = typeof r.department === "string" ? departments.get(collapse(r.department).toLowerCase()) ?? null : null;
  return {
    kind,
    title,
    detail: clip(r.detail, 2000),
    department,
    due_date: validDate(r.due_date),
    points,
    mandatory: r.mandatory === true,
    source_page: page,
    source_quote: quote,
    source_checked: quoteInText(quote, source.text),
  };
}

/** Null when the answer is not the shape asked for at all. */
export function parseReading(raw: unknown, source: SourceInfo): Reading | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (!Array.isArray(r.items)) return null;
  const departments = new Map(source.departments.map((d) => [collapse(d).toLowerCase(), d]));
  return {
    doc_type: oneLine(r.doc_type, 80),
    summary: clip(r.summary, 4000),
    ask_hint: BID_ASKS.find((a) => a === r.ask_hint) ?? null,
    items: r.items.map((i) => parseItem(i, source, departments)).filter((i): i is ReadItem => i !== null),
  };
}

/** What makes two lines "the same item": the kind and the title, whatever the case, spacing or closing punctuation. */
export const itemKey = (item: { kind: string; title: string }): string => `${item.kind}|${collapse(item.title).toLowerCase().replace(/[.;:,\s]+$/, "")}`;

/** The parts of one long document as one reading: duplicates dropped, technical in one part and commercial in another means both. */
export function mergeReadings(readings: Reading[]): Reading {
  const hints = new Set(readings.map((r) => r.ask_hint).filter(Boolean));
  const ask_hint: BidAsk | null = hints.has("both") || (hints.has("technical") && hints.has("commercial")) ? "both" : hints.has("technical") ? "technical" : hints.has("commercial") ? "commercial" : null;
  const summaries = readings.map((r) => r.summary).filter((s): s is string => !!s);
  return {
    doc_type: readings.find((r) => r.doc_type)?.doc_type ?? null,
    summary: clip(summaries.join("\n\n"), 4000),
    ask_hint,
    items: readings.flatMap((r) => r.items),
  };
}

/**
 * The lines to propose: none that repeats another, none whose kind and title a person already decided on this tender, at most
 * `max`. `over` counts what the cap left out.
 */
export function newSuggestions(items: ReadItem[], decided: { kind: string; title: string }[], max: number = READ_LIMITS.itemsPerFile): { items: ReadItem[]; over: number } {
  const seen = new Set(decided.map(itemKey));
  const fresh: ReadItem[] = [];
  for (const item of items) {
    const key = itemKey(item);
    if (seen.has(key)) continue;
    seen.add(key);
    fresh.push(item);
  }
  const room = Math.max(0, max);
  return { items: fresh.slice(0, room), over: Math.max(0, fresh.length - room) };
}
