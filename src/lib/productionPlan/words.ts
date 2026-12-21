import { addDays, isIsoDay, weekdayOf } from "./rules";
import type { PlanMould } from "./types";

// Days and moulds as people say them. Shared by the Ask bar, the Excel list and the placing of one named piece.

export const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, "");

// ── Days ─────────────────────────────────────────────────────────────────

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
export const SHORT_DAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const SHORT_MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Thu 24 Dec". */
export const fmtDay = (day: string): string => `${SHORT_DAY[weekdayOf(day)]} ${Number(day.slice(8, 10))} ${SHORT_MONTH[Number(day.slice(5, 7)) - 1]}`;

const nameIndex = (names: readonly string[], word: string): number => {
  if (word.length < 3) return -1;
  const i = names.findIndex((n) => n === word);
  return i >= 0 ? i : names.findIndex((n) => n.startsWith(word));
};
const build = (y: number, m: number, d: number): string | null => {
  if (!(y >= 1900 && y <= 2200 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
  const s = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  return isIsoDay(s) ? s : null;
};
/** A day without a year is the next one that is not in the past. */
const noYear = (m: number, d: number, today: string): string | null => {
  const y = Number(today.slice(0, 4));
  const a = build(y, m, d);
  if (a && a >= today) return a;
  return build(y + 1, m, d);
};

/** A day in words or figures: 2026-12-24, 24/12/2026, 24 December, December 24, tomorrow, Thursday (the next one after today). Day first on slashes. Null when it is not a day. */
export function parseDay(text: string, today: string): string | null {
  const t = text.trim().toLowerCase().replace(/,/g, " ").replace(/\s+/g, " ").replace(/[.?!]+$/, "");
  if (!t) return null;
  if (t === "today") return today;
  if (t === "tomorrow") return addDays(today, 1);
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  if (m) return build(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(t);
  if (m) return build(m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]), Number(m[2]), Number(m[1]));
  m = /^(\d{1,2})\/(\d{1,2})$/.exec(t);
  if (m) return noYear(Number(m[2]), Number(m[1]), today);
  m = /^(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?([a-z]{3,9})(?:\s+(\d{4}))?$/.exec(t);
  if (m && nameIndex(MONTHS, m[2]) >= 0) return m[3] ? build(Number(m[3]), nameIndex(MONTHS, m[2]) + 1, Number(m[1])) : noYear(nameIndex(MONTHS, m[2]) + 1, Number(m[1]), today);
  m = /^([a-z]{3,9})\s+(\d{1,2})(?:st|nd|rd|th)?(?:\s+(\d{4}))?$/.exec(t);
  if (m && nameIndex(MONTHS, m[1]) >= 0) return m[3] ? build(Number(m[3]), nameIndex(MONTHS, m[1]) + 1, Number(m[2])) : noYear(nameIndex(MONTHS, m[1]) + 1, Number(m[2]), today);
  m = /^(?:on\s+|next\s+|this\s+|coming\s+)?([a-z]{3,9})$/.exec(t);
  if (m) {
    const w = nameIndex(WEEKDAYS, m[1]);
    if (w >= 0) { let d = addDays(today, 1); while (weekdayOf(d) !== w) d = addDays(d, 1); return d; }
  }
  return null;
}

export const inReach = (day: string, today: string): boolean => day >= addDays(today, -30) && day <= addDays(today, 800);

// ── Moulds ───────────────────────────────────────────────────────────────

const bayNo = (m: PlanMould): string | null => (m.bay ? String(Number(m.bay.replace(/\D/g, "")) || m.bay) : null);

/** A mould or line in words: "14A", "14 a", "table 14 mould A", "line 3", "bay 2 line 1", or its full name. Null when none or more than one fits. */
export function findMould(text: string, moulds: readonly PlanMould[]): PlanMould | null {
  const t = text.toLowerCase();
  const line = /\bline\s*0*(\d{1,3})\b/.exec(t);
  if (line) {
    const bay = /\bbay\s*0*(\d{1,3})\b/.exec(t);
    const lineRe = new RegExp(`\\bline\\s*0*${line[1]}\\b`, "i");
    const hit = moulds.filter((m) => m.board === "hollow_core" && lineRe.test(m.name)
      && (!bay || bayNo(m) === String(Number(bay[1])) || new RegExp(`\\bbay\\s*0*${Number(bay[1])}\\b`, "i").test(m.name)));
    return hit.length === 1 ? hit[0] : null;
  }
  const re = /(?<![0-9])0*(\d{1,3})(?:\s*-?\s*(?:mould|mold|slot))?\s*-?\s*([a-z])\b/g;
  for (let m = re.exec(t); m; m = re.exec(t)) {
    const hit = moulds.filter((x) => x.table_no === Number(m[1]) && (x.slot ?? "").toLowerCase() === m[2]);
    if (hit.length === 1) return hit[0];
  }
  const n = norm(t);
  const byName = moulds.filter((m) => norm(m.name).length >= 3 && n.includes(norm(m.name)));
  return byName.length === 1 ? byName[0] : null;
}

/** The day a sentence names, the longest wording first ("27 December" before "Sunday"). Null when it names none. */
export function findDay(text: string, today: string): string | null {
  const w = text.trim().split(/\s+/).filter(Boolean);
  for (let len = Math.min(4, w.length); len >= 1; len--) for (let i = 0; i + len <= w.length; i++) { const d = parseDay(w.slice(i, i + len).join(" "), today); if (d) return d; }
  return null;
}

/** The moulds a sentence names: one mould ("20A", "line 3"), or both moulds of a table ("table 20"). Null = it names none; an empty list = it names one that is not here. */
export function mouldsNamed(text: string, moulds: readonly PlanMould[]): PlanMould[] | null {
  const one = findMould(text, moulds);
  if (one) return [one];
  const table = /\b(?:table|mould|mold)\s*0*(\d{1,3})(?![0-9])/i.exec(text);
  if (table && !/^\s?[a-z]\b/i.test(text.slice(table.index + table[0].length))) return moulds.filter((m) => m.table_no === Number(table[1]));
  return /\b(?:table|mould|mold|line|bay)\s*\d|\b\d{1,3}\s?[a-z]\b/i.test(text) ? [] : null;
}
