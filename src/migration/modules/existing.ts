import type { Scalar } from "../contract";

// What D365 already holds of an item, row by row. Pure: the rows of the file, the records read back, the key fields and the fields to compare.

export type Existence = "new" | "already" | "differs";
export type ExistsRow = { key: string; state: Existence; /** Fields whose value in D365 is not the one in the file. */ differs: string[] };
export type ExistsSummary = { in_file: number; already: number; new: number; differs: number };

const text = (v: Scalar | undefined): string => (v === null || v === undefined ? "" : String(v).trim());
/** Numbers compare as numbers (10 and "10.00"), everything else as text without case. */
function same(a: Scalar | undefined, b: Scalar | undefined): boolean {
  const x = text(a), y = text(b);
  if (x.toLowerCase() === y.toLowerCase()) return true;
  const nx = Number(x), ny = Number(y);
  return x !== "" && y !== "" && Number.isFinite(nx) && Number.isFinite(ny) && nx === ny;
}
const keyOf = (rec: Record<string, Scalar | undefined>, keys: readonly string[]): string => keys.map((k) => text(rec[k]).toLowerCase()).join("|");

/**
 * `file` and `there` are keyed by the same field names (D365's). `compare` are the fields that count when a record is found: a field the file leaves
 * empty does not count (the load would not change it), and a field D365 does not return is not compared.
 */
export function compareRecords(file: readonly Record<string, Scalar>[], there: readonly Record<string, string>[], keys: readonly string[], compare: readonly string[]): ExistsRow[] {
  const found = new Map(there.map((r) => [keyOf(r, keys), r] as const));
  return file.map((rec): ExistsRow => {
    const key = keyOf(rec, keys);
    const hit = found.get(key);
    const shown = keys.map((k) => text(rec[k])).join(" · ");
    if (!key.replace(/\|/g, "")) return { key: shown, state: "new", differs: [] };
    if (!hit) return { key: shown, state: "new", differs: [] };
    const differs = compare.filter((f) => f in hit && text(rec[f]) !== "" && !same(rec[f], hit[f]));
    return { key: shown, state: differs.length ? "differs" : "already", differs };
  });
}

export function summarise(rows: readonly ExistsRow[]): ExistsSummary {
  return { in_file: rows.length, already: rows.filter((r) => r.state === "already").length, new: rows.filter((r) => r.state === "new").length, differs: rows.filter((r) => r.state === "differs").length };
}

/** Rows to send: a record that is already there is not sent again. A record that differs is sent only when the user asked for it. */
export const toSend = <T>(rows: readonly T[], state: readonly ExistsRow[], withDiffering: boolean): T[] => rows.filter((_, i) => state[i]?.state === "new" || (withDiffering && state[i]?.state === "differs"));
