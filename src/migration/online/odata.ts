import { OnlineError } from "../contract";
import type { OnlineClient, Scalar, SourceRow } from "../contract";
import { parseNumber } from "../engine/parse";
import { roundTo } from "../engine/decimal";

// Shared by the two online source packs: one page of an OData collection, flattened to rows.

export type Page = { value: Record<string, unknown>[]; next: string | null };

/** First page from `path`, later pages from the server's own link (`cursor`). Only the cursor is ever followed; the client refuses another host. */
export async function page(client: OnlineClient, path: string, cursor: string | null): Promise<Page> {
  const j = await client.get<{ value?: Record<string, unknown>[]; "@odata.nextLink"?: string }>(cursor ?? path);
  return { value: Array.isArray(j?.value) ? j.value : [], next: j?.["@odata.nextLink"] ?? null };
}

/** Every page, for small lists that are read inside one call (a few hundred rows at most). `max` stops a runaway. */
export async function all(client: OnlineClient, path: string, max = 200_000): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  let cursor: string | null = null;
  do {
    const p: Page = await page(client, path, cursor);
    out.push(...p.value);
    cursor = p.next;
  } while (cursor && out.length < max);
  return out;
}

export const lit = (v: string): string => `'${v.replace(/'/g, "''")}'`;
export const scalar = (v: unknown): Scalar => (v === undefined || v === null ? null : typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? v : null);

/** Only the named columns of a record, scalars only. */
export function pick(rec: Record<string, unknown>, columns: readonly string[]): SourceRow {
  const row: SourceRow = {};
  for (const c of columns) row[c] = scalar(rec[c]);
  return row;
}

export const num = (v: unknown): number => (typeof v === "number" ? v : Number(v) || 0);

/** A decimal that may arrive as text ("1,234.50") or number. Text that is not clearly a number stops the reading: a guessed amount is worse. */
export const dec = (v: unknown): number => {
  if (typeof v === "number") return v;
  if (typeof v !== "string") return 0;
  const p = parseNumber(v);
  if (!p.ok) throw new OnlineError(`The old system sent an amount that cannot be read: "${p.shown}"`, 422);
  return p.value ?? 0;
};
/** A computed amount without floating point noise. No currency is assumed: some have three decimals; the target rounds to its own. */
export const exact = (n: number): number => roundTo(n, 6);

// ---- cursors that carry state --------------------------------------------------------------------------------------------------------
// The runner keeps `cursor` as free text. A plain paging link is an address; anything else is a JSON object with the running sums or a wait.

/** Largest cursor we hand back; a bigger running sum means the old system has too many accounts or dimensions for this route. */
export const MAX_CURSOR_CHARS = 600_000;

export type StateCursor = {
  /** Next page address; null when the first page has not been read. */
  link?: string | null;
  /** Running sums by key: [debit, credit]. */
  acc?: Record<string, [number, number]>;
  /** Which stream of an object is being read (BC: invoices, then credit memos). */
  part?: string;
  /** The page only waits: the runner calls again after a delay. */
  wait?: true;
  /** Package export: the execution id and the step. */
  exec?: string;
  step?: "export";
};

export const parseState = (cursor: string | null): StateCursor | null => {
  if (!cursor || !cursor.startsWith("{")) return null;
  try { return JSON.parse(cursor) as StateCursor; } catch { return null; }
};

export function encodeState(state: StateCursor, what = "accounts"): string {
  const text = JSON.stringify(state);
  if (text.length > MAX_CURSOR_CHARS) throw new OnlineError(`There are too many ${what} to add up in one pass. Export a trial balance to a file and use Files instead.`, 413);
  return text;
}
