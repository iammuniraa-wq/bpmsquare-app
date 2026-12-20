import type { Scalar, SourceRow } from "../contract";

// What the AI is told about each old column. Never a whole record: counts, shapes, three masked samples, and the full value list only
// for a short list that repeats (codes such as DOMESTIC, 30D, Active).

export type ColumnProfile = {
  column: string; filled: number; distinct: number; max_len: number;
  /** The most common shapes, e.g. "9×15" (15 digits), "a×3 9×4" (letters then digits). */
  shapes: string[];
  samples: string[];
  /** Every value with its count, only for a code list. */
  values: { v: string; n: number }[] | null;
};

const MAX_VALUES = 12;
const MAX_TEXT = 60;

const str = (v: Scalar): string => (v === null || v === undefined ? "" : String(v)).trim();

/** Letters after the first three of a word and the middle of a long number become dots; short words such as "Box" stay readable. */
export function mask(value: string): string {
  const s = value.length > MAX_TEXT ? value.slice(0, MAX_TEXT) + "…" : value;
  return s
    .replace(/\d{5,}/g, (d) => d.slice(0, 2) + "•".repeat(d.length - 4) + d.slice(-2))
    .replace(/\p{L}{4,}/gu, (w) => w.slice(0, 3) + "•".repeat(Math.min(w.length - 3, 6)));
}

/** Digits become 9, letters a, the rest stays; runs are counted: "C-0001" -> "a 9×4" with the dash kept as "-". */
export function shape(value: string): string {
  const classes = [...value.slice(0, 40)].map((c) => (/\d/.test(c) ? "9" : /\p{L}/u.test(c) ? "a" : /\s/.test(c) ? " " : c));
  const out: string[] = [];
  for (let i = 0; i < classes.length;) {
    let j = i;
    while (j < classes.length && classes[j] === classes[i]) j++;
    const n = j - i;
    out.push(classes[i] === " " ? "_" : n > 1 ? `${classes[i]}×${n}` : classes[i]);
    i = j;
  }
  return out.join(" ");
}

export function profileColumns(columns: readonly string[], rows: readonly SourceRow[]): { profiles: ColumnProfile[]; empty: string[] } {
  const profiles: ColumnProfile[] = [];
  const empty: string[] = [];
  for (const column of columns) {
    const counts = new Map<string, number>();
    const shapes = new Map<string, number>();
    let filled = 0;
    let max = 0;
    for (const r of rows) {
      const v = str(r[column] ?? null);
      if (!v) continue;
      filled++;
      max = Math.max(max, v.length);
      counts.set(v, (counts.get(v) ?? 0) + 1);
      const sh = shape(v);
      shapes.set(sh, (shapes.get(sh) ?? 0) + 1);
    }
    if (!filled) { empty.push(column); continue; }
    const distinct = counts.size;
    const codeList = distinct <= MAX_VALUES && filled >= distinct * 3;
    const byCount = [...counts.entries()].sort((a, b) => b[1] - a[1]);
    profiles.push({
      column, filled, distinct, max_len: max,
      shapes: [...shapes.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([s]) => s),
      samples: codeList ? [] : spread(byCount.map(([v]) => v)).map(mask),
      values: codeList ? byCount.map(([v, n]) => ({ v: v.length > MAX_TEXT ? v.slice(0, MAX_TEXT) + "…" : v, n })) : null,
    });
  }
  return { profiles, empty };
}

/** Three samples from different places, so one odd value at the top does not hide the usual form. */
function spread(values: string[]): string[] {
  if (values.length <= 3) return values;
  return [values[0], values[Math.floor(values.length / 2)], values[values.length - 1]];
}
