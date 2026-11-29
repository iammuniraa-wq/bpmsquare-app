import { talkModel } from "./model";

// What the screen is given so it can draw a full answer and filter it without another request: the matched rows reduced to the semantic
// layer's own fields. PURE. From the shared lists it takes only what their whitelist already lets the caller query: the title, the
// reference, the measure, the dimensions, one date and the result. Cost is added afterwards, by the server, for the in-app answer only.

export const EXPLORE_MAX_ROWS = 3000;

export type TalkRecord = {
  id: string;
  title: string;
  ref: string | null;
  /** The measure, null when the row has none. */
  v: number | null;
  /** The model's date as yyyy-mm-dd. */
  at: string | null;
  outcome: string | null;
  d: Record<string, string | null>;
  /** Cost, and the amount that cost covers. Both absent or null when no cost is recorded. */
  c?: number | null;
  cv?: number | null;
  /** Priced lines under this record, and how many of them carry a cost (a BOQ line is its own one). */
  n?: number;
  nc?: number;
};

export type Explore = {
  object: string;
  records: TalkRecord[];
  /** The reference of the one parent the rows belong to (the tender, for BOQ lines). */
  parentRef: string | null;
  /** Tenant labels for dimension values the semantic layer cannot know (deal stages). */
  labels?: Record<string, Record<string, string>>;
  today: string;
  /** The server looked for costs: "yes" they are on the records, "failed" they could not be read. Absent = not looked for. */
  cost?: "yes" | "failed";
};

const read = (row: unknown, path: string): unknown => path.split(".").reduce<unknown>((o, k) => (o == null ? undefined : (o as Record<string, unknown>)[k]), row);
const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : null);
const number = (v: unknown): number | null => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

/**
 * Whether a compiled query can be answered in full. A "top N" (limit) or a condition on a group's total (having) is about a different
 * set than "every row the filters match", so those keep the single-chart answer rather than a headline about the wrong rows.
 */
export function explorableQuery(compiledQuery: string): boolean {
  const sp = new URLSearchParams(compiledQuery);
  return !sp.has("limit") && !sp.has("having");
}

/** The explore payload for the rows the question's filters match, or null when this object or this set cannot carry a full answer. */
export function buildExplore(object: string, matched: readonly Record<string, unknown>[], today: string, labels?: Explore["labels"]): Explore | null {
  const model = talkModel(object);
  if (!model) return null;
  const rows = model.exclude ? matched.filter((r) => read(r, model.exclude!.path) !== model.exclude!.value) : matched;
  if (rows.length === 0 || rows.length > EXPLORE_MAX_ROWS) return null;
  let parentRef: string | null = null;
  if (model.singleParentPath) {
    if (new Set(rows.map((r) => read(r, model.singleParentPath!))).size !== 1) return null;
    parentRef = text(rows[0].tender_ref) ?? text(rows[0].tender_no);
  }
  const records = rows.map((r, i): TalkRecord => ({
    id: text(r.id) ?? String(i),
    title: text(read(r, model.titlePath)) ?? text(model.refPath ? read(r, model.refPath) : null) ?? `${model.one} ${i + 1}`,
    ref: model.refPath ? text(read(r, model.refPath)) : null,
    v: model.measure ? number(read(r, model.measure.path)) : null,
    at: model.time ? text(read(r, model.time.path))?.slice(0, 10) ?? null : null,
    outcome: model.outcomePath ? text(read(r, model.outcomePath)) : null,
    d: Object.fromEntries(model.dimensions.map((dim) => [dim.key, text(read(r, dim.path))])),
  }));
  return { object, records, parentRef, ...(labels ? { labels } : {}), today };
}
