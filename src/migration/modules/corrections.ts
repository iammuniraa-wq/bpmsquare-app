import type { FieldRule, SourceRow } from "../contract";
import type { Issue } from "./entity";

// Corrections: only rows D365 would refuse. A value is fixed in the client's own file (the column the field is mapped from), one row at a time or
// every row that carries the same wrong value; then the step is checked again. Pure: rows and rules in, rows out.

export type IssueFilter = { field?: string | null; kind?: Issue["kind"] | null };
export const filterIssues = (issues: readonly Issue[], f: IssueFilter): Issue[] => issues.filter((i) => (!f.field || i.field === f.field) && (!f.kind || i.kind === f.kind));

/** Problem kinds present, with how many rows each hits, for the filter. */
export function kindsOf(issues: readonly Issue[]): { kind: Issue["kind"]; rows: number }[] {
  const by = new Map<Issue["kind"], Set<number>>();
  for (const i of issues) by.set(i.kind, (by.get(i.kind) ?? new Set()).add(i.row));
  return [...by].map(([kind, rows]) => ({ kind, rows: rows.size }));
}
export const KIND_LABEL: Record<Issue["kind"], string> = { empty: "Empty", type: "Wrong type", long: "Too long", duplicate: "Same key twice" };

export type Fix = { field: string; to: string } & ({ row: number } | { from: string });
export type Fixed = { rows: SourceRow[]; changed: number } | { error: string };

const cell = (v: unknown): string => (v === null || v === undefined ? "" : String(v).trim());

/**
 * Applies a fix. `row`: that row only. `from`: every row that has a problem in this field and carries this exact value. A field that is not taken
 * from a column of the file (a fixed value, a value list, left empty) cannot be fixed here: the mapping is what to change.
 */
export function applyFix(rows: readonly SourceRow[], rules: readonly FieldRule[], issues: readonly Issue[], fix: Fix): Fixed {
  const rule = rules.find((r) => r.field === fix.field);
  if (!rule?.source || (rule.rule !== "as_is" && rule.rule !== "map")) return { error: "This value does not come from a column of the file. Change the mapping instead." };
  const column = rule.source;
  const bad = new Set(issues.filter((i) => i.field === fix.field).map((i) => i.row));
  const out = rows.map((r) => ({ ...r }));
  const hits = "row" in fix ? (bad.has(fix.row) && fix.row >= 0 && fix.row < out.length ? [fix.row] : []) : out.map((r, i) => i).filter((i) => bad.has(i) && cell(out[i][column]) === fix.from.trim());
  if (!hits.length) return { error: "No row with a problem matches. Check the file again." };
  for (const i of hits) out[i][column] = fix.to;
  return { rows: out, changed: hits.length };
}
