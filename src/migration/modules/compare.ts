import type { Scalar } from "../contract";
import { compareRecords } from "./existing";

// The plan of an item against what the target company already holds (section 5.2 of docs/design/migration-2050.md). Pure.
// Four states per key: new (inserted), same (nothing), differs (one card; default keep what D365 has), extra (in D365, not in the plan: LEFT ALONE).

export type KeyState = "new" | "same" | "differs" | "extra";
export type Row = Record<string, Scalar>;

const text = (v: Scalar | undefined): string => (v === null || v === undefined ? "" : String(v).trim());
export const keyText = (rec: Record<string, Scalar | undefined>, keys: readonly string[]): string => keys.map((k) => text(rec[k])).join(" · ");
const norm = (rec: Record<string, Scalar | undefined>, keys: readonly string[]): string => keys.map((k) => text(rec[k]).toLowerCase()).join("|");

export type PlanKey = { key: string; state: "new" | "same" | "differs"; differs: string[]; row: Row };
export type Compared = {
  rows: PlanKey[];
  /** Keys the target has and the plan does not. Never written, never asked about. */
  extra: string[];
  counts: Record<KeyState, number>;
};

/** `compare`: the fields that count (every writable field the plan fills, except the per-company ones). */
export function compareToTarget(plan: readonly Row[], there: readonly Record<string, Scalar | undefined>[], keys: readonly string[], compare: readonly string[]): Compared {
  const asText = there.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, text(v)])) as Record<string, string>);
  const found = compareRecords(plan as Record<string, Scalar>[], asText, keys, compare);
  const rows: PlanKey[] = plan.map((row, i) => {
    const f = found[i];
    return { key: keyText(row, keys), state: f.state === "already" ? "same" : f.state, differs: f.differs, row };
  });
  const inPlan = new Set(plan.map((r) => norm(r, keys)));
  const extra = there.filter((r) => !inPlan.has(norm(r, keys))).map((r) => keyText(r, keys));
  const n = (s: KeyState): number => (s === "extra" ? extra.length : rows.filter((r) => r.state === s).length);
  return { rows, extra, counts: { new: n("new"), same: n("same"), differs: n("differs"), extra: n("extra") } };
}

export type Writes = {
  insert: Row[];
  /** Records to update, with only the fields that differ. */
  update: { key: string; row: Row; fields: string[] }[];
};

/** What a load sends. `keep` says, per key of a record that differs, whose values win; the default is what D365 has. Extra records are never in it. */
export function writesOf(c: Compared, keep: (key: string) => "d365" | "plan" = () => "d365", o: { updateOnly?: boolean } = {}): Writes {
  const insert = o.updateOnly ? [] : c.rows.filter((r) => r.state === "new").map((r) => r.row);
  const update = c.rows.filter((r) => r.state === "differs" && keep(r.key) === "plan").map((r) => ({ key: r.key, row: Object.fromEntries(r.differs.map((f) => [f, r.row[f]])) as Row, fields: r.differs }));
  return { insert, update };
}

export type OneCompared = {
  /** new: the target has no record. fill: only empty fields to fill. differs: a filled field has another value. */
  state: "new" | "fill" | "same" | "differs";
  /** Fields the target leaves empty and the plan fills. */
  fill: string[];
  /** Fields the target has filled with another value. */
  differs: string[];
};

/** A single record per company (shape "one"). It is updated, never inserted: a missing target record is `new` and the load says so. */
export function compareOne(plan: Row | null, there: Record<string, Scalar | undefined> | null, fields: readonly string[]): OneCompared {
  if (!there) return { state: "new", fill: [], differs: [] };
  const fill: string[] = [];
  const differs: string[] = [];
  for (const f of fields) {
    const want = plan ? text(plan[f]) : "";
    if (want === "") continue;
    const have = text(there[f]);
    if (have === "") fill.push(f);
    else if (have.toLowerCase() !== want.toLowerCase() && !(Number.isFinite(Number(have)) && Number.isFinite(Number(want)) && Number(have) === Number(want))) differs.push(f);
  }
  return { state: differs.length ? "differs" : fill.length ? "fill" : "same", fill, differs };
}

/** The fields to send for a single record: the empty ones the plan fills (when allowed), and the differing ones only when the decision keeps the plan. */
export function oneWrite(plan: Row, c: OneCompared, o: { fill: boolean; keep: "d365" | "plan" }): Row {
  const fields = [...(o.fill ? c.fill : []), ...(o.keep === "plan" ? c.differs : [])];
  return Object.fromEntries(fields.map((f) => [f, plan[f]])) as Row;
}
