// How a file writes its numbers: a decimal point or a decimal comma. It is decided once for the whole file, never value by value,
// because "1.500" is one and a half in one file and fifteen hundred in the next.
import type { FieldRule, ObjectId, SourceRow } from "../contract";
import { OBJECT_BY_ID } from "../model/objects";
import { FileError } from "./filesGuard";

export type NumberFormat = "point" | "comma";
type Evidence = NumberFormat | "either" | "none";

const PLAIN = /^[+-]?\d+([.,]\d+)*$/;
const WRITTEN: Record<NumberFormat, RegExp> = {
  point: /^[+-]?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?$/,
  comma: /^[+-]?(\d{1,3}(\.\d{3})+|\d+)(,\d+)?$/,
};

const squeeze = (v: string): string => v.replace(/[\s\u00a0\u202f']/g, "");

/** What one value says about the format. "either": it reads as a number both ways, with two different values. */
export function evidenceOf(value: string): Evidence {
  const s = squeeze(value);
  if (!PLAIN.test(s)) return "none";
  const marks = s.match(/[.,]/g);
  if (!marks) return "none";
  const last = marks[marks.length - 1];
  const other = (m: string): NumberFormat => (m === "." ? "comma" : "point");
  if (marks.some((m) => m !== last)) return last === "," ? "comma" : "point";
  if (marks.length > 1) return other(last);
  const [before, after] = s.replace(/^[+-]/, "").split(last);
  // Three digits after one separator is how thousands are written; unless the front cannot be a thousands group.
  if (after.length === 3 && before.length <= 3 && before !== "0") return "either";
  return last === "," ? "comma" : "point";
}

const rewrite = (value: string, format: NumberFormat): string => {
  const s = squeeze(value);
  if (!WRITTEN[format].test(s)) return value;
  return format === "comma" ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
};

/**
 * The rows with their numbers written one way (decimal point, no thousands separators). Columns mapped to a number field decide
 * the format; columns no field uses yet are rewritten too, so mapping one later does not change what its values mean.
 * Columns mapped to text, dates or yes/no are never touched.
 */
export function normalizeNumbers(object: ObjectId, fields: readonly FieldRule[], columns: readonly string[], rows: readonly SourceRow[], delimiter: string | null): SourceRow[] {
  const types = new Map(OBJECT_BY_ID[object].fields.map((f) => [f.id, f.type]));
  const numeric = new Set<string>();
  const other = new Set<string>();
  for (const f of fields) if (f.source) (types.get(f.field) === "number" ? numeric : other).add(f.source);
  const found: Partial<Record<NumberFormat, { row: number; value: string }>> = {};
  let unsure: { row: number; value: string } | null = null;
  rows.forEach((r, i) => {
    for (const c of numeric) {
      const v = r[c];
      if (typeof v !== "string") continue;
      const e = evidenceOf(v);
      if (e === "either") unsure ??= { row: i + 2, value: v };
      else if (e !== "none") found[e] ??= { row: i + 2, value: v };
    }
  });
  if (found.point && found.comma) {
    throw new FileError(`The file writes numbers two ways: "${found.comma.value}" in row ${found.comma.row} and "${found.point.value}" in row ${found.point.row}. Use one way and upload again.`);
  }
  let format: NumberFormat | null = found.comma ? "comma" : found.point ? "point" : null;
  if (!format && delimiter === ",") format = "point";
  if (!format) {
    const u = unsure as { row: number; value: string } | null;
    if (u) throw new FileError(`"${u.value}" in row ${u.row} can be read two ways. Write the amounts with two decimals, for example 1500.00, and upload again.`);
    return [...rows];
  }
  const touch = columns.filter((c) => numeric.has(c) || !other.has(c));
  return rows.map((r) => {
    const out: SourceRow = { ...r };
    for (const c of touch) {
      const v = out[c];
      if (typeof v === "string" && /[.,\s\u00a0\u202f']/.test(v) && evidenceOf(v) !== "none") out[c] = rewrite(v, format);
    }
    return out;
  });
}
