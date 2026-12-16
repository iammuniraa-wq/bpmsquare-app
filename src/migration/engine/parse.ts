import type { Scalar } from "../contract";

// Reading one old value as text, number, date or yes/no. Each returns { ok: false } instead of guessing: a guessed amount is worse than a record that waits.

export type Parsed<T> = { ok: true; value: T | null } | { ok: false; shown: string };

const shown = (v: Scalar): string => String(v).trim().slice(0, 60);

export function parseText(v: Scalar | undefined): string | null {
  if (v === null || v === undefined) return null;
  const s = (typeof v === "string" ? v : String(v)).trim();
  return s === "" ? null : s;
}

const GROUPED = /^[+-]?\d{1,3}(,\d{3})+(\.\d+)?$/;
const SIMPLE = /^[+-]?(\d+(\.\d*)?|\.\d+)$/;

/** Accepts 1234.5 and "1,234.50". A comma that is not a thousands separator ("12,5") is refused: it could be 12.5 or 125. */
export function parseNumber(v: Scalar | undefined): Parsed<number> {
  if (v === null || v === undefined) return { ok: true, value: null };
  if (typeof v === "number") return Number.isFinite(v) ? { ok: true, value: v === 0 ? 0 : v } : { ok: false, shown: shown(v) };
  if (typeof v === "boolean") return { ok: false, shown: shown(v) };
  const s = v.replace(/[\s ]/g, "");
  if (s === "") return { ok: true, value: null };
  if (!GROUPED.test(s) && !SIMPLE.test(s)) return { ok: false, shown: shown(v) };
  const n = Number(s.replace(/,/g, ""));
  return Number.isFinite(n) ? { ok: true, value: n === 0 ? 0 : n } : { ok: false, shown: shown(v) };
}

// What AX (1900-01-01) and NAV / SQL Server (1753-01-01) store when a date is empty.
const EMPTY_DATES = new Set(["1900-01-01", "1753-01-01"]);
const ISO = /^(\d{4})-(\d{2})-(\d{2})(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?\s*(?:Z|[+-]\d{2}:?\d{2})?)?$/i;

/** ISO date or date-time -> "YYYY-MM-DD". The date is taken as written: a time zone never moves an invoice to another day. */
export function parseDate(v: Scalar | undefined): Parsed<string> {
  if (v === null || v === undefined) return { ok: true, value: null };
  if (typeof v !== "string") return { ok: false, shown: shown(v) };
  const s = v.trim();
  if (s === "") return { ok: true, value: null };
  const m = ISO.exec(s);
  if (!m) return { ok: false, shown: shown(v) };
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const real = new Date(Date.UTC(y, mo - 1, d));
  if (mo < 1 || mo > 12 || d < 1 || real.getUTCFullYear() !== y || real.getUTCMonth() !== mo - 1 || real.getUTCDate() !== d) return { ok: false, shown: shown(v) };
  const day = `${m[1]}-${m[2]}-${m[3]}`;
  return { ok: true, value: EMPTY_DATES.has(day) ? null : day };
}

const YES = new Set(["1", "true", "yes"]);
const NO = new Set(["0", "false", "no"]);

export function parseBool(v: Scalar | undefined): Parsed<boolean> {
  if (v === null || v === undefined) return { ok: true, value: null };
  if (typeof v === "boolean") return { ok: true, value: v };
  const s = String(v).trim().toLowerCase();
  if (s === "") return { ok: true, value: null };
  if (YES.has(s)) return { ok: true, value: true };
  if (NO.has(s)) return { ok: true, value: false };
  return { ok: false, shown: shown(v) };
}
