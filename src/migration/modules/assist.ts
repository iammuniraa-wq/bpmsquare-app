import type { Row } from "./compare";
import type { Assist, ModuleDef, StepDef } from "./types";

// The assist of a by-hand item (section 5 of docs/design/migration-no-gaps.md): what the cockpit reads for it and how it proves it is done. Pure.

export type AssistState = {
  source: number | null;
  target: number | null;
  /** The first keys the new company lacks. No rows are kept beyond these. */
  missing: string[];
  at: string;
  /** true: proved done; false: the check failed; null: nothing could be proved, so the person decides. */
  ok: boolean | null;
  message: string;
};

export const MISSING_KEPT = 20;

export const assistItems = (def: ModuleDef): { step: StepDef; item: string; assist: Assist }[] =>
  def.steps.flatMap((s) => (s.kind === "manual" ? s.items.flatMap((i) => (i.assist ? [{ step: s, item: i.id, assist: i.assist }] : [])) : []));

const text = (v: Row[string] | undefined): string => (v === null || v === undefined ? "" : String(v).trim());
const keyOf = (r: Row, on: readonly string[]): string => on.map((f) => text(r[f])).join(" · ");

export type CompanyRows = { code: string; rows: Row[] | null };
export type AssistInput = {
  assist: Assist;
  at: string;
  /** The source company's records. null = not read. */
  source: Row[] | null;
  /** For a "zero" check: the source records counted instead of read. Wins over `source` when given. */
  sourceCount?: number | null;
  targets: readonly CompanyRows[];
  /** For a "refs" check: the records of the other item per company, and the field that holds their key. */
  refs?: { field: string; companies: readonly CompanyRows[] };
  /** The source and the new system hold one and the same list, so reading it proves nothing about a new company. */
  oneList?: boolean;
};

const count = (rows: readonly CompanyRows[]): number | null => (rows.some((r) => r.rows === null) ? null : rows.reduce((n, r) => n + (r.rows as Row[]).length, 0));

export function evaluate(i: AssistInput): AssistState {
  const check = i.assist.check;
  const out = (ok: boolean | null, message: string, missing: string[] = [], source = i.source?.length ?? null): AssistState =>
    ({ source, target: count(i.targets), missing: missing.slice(0, MISSING_KEPT), at: i.at, ok, message });
  // Names that were not read from a live system never prove anything: the figures are shown and the person ticks.
  const settle = (s: AssistState): AssistState => (i.assist.read?.verified === false ? { ...s, ok: null, message: `${s.message}. The names behind this check are not confirmed yet` } : s);
  const unread = (): AssistState => out(null, "D365 has not given this list");
  if (!check) return out(null, "Read");
  if (check.kind === "zero") {
    const n = i.sourceCount !== undefined ? i.sourceCount : i.source === null ? null : i.source.length;
    if (n === null) return unread();
    return settle(n ? out(false, `${n} still open in the old company`, [], n) : out(true, "Nothing left open in the old company", [], 0));
  }
  if (i.targets.some((t) => t.rows === null)) return unread();
  if (check.kind === "rows") {
    const none = i.targets.filter((t) => !t.rows!.length).map((t) => t.code);
    return settle(none.length ? out(false, `Not there yet in ${none.join(", ")}`, none) : out(true, "There"));
  }
  if (check.kind === "refs") {
    const refs = i.refs;
    if (!refs || refs.companies.some((c) => c.rows === null)) return unread();
    let total = 0;
    const missing: string[] = [];
    for (const t of i.targets) {
      const have = new Set(t.rows!.map((r) => text(r[check.field]).toLowerCase()));
      for (const r of refs.companies.find((c) => c.code === t.code)?.rows ?? []) {
        total += 1;
        const k = text(r[refs.field]);
        if (k && !have.has(k.toLowerCase())) missing.push(`${t.code} · ${k}`);
      }
    }
    if (!total) return out(null, "Nothing to check yet");
    return settle(missing.length ? out(false, `${missing.length} of ${total} have none`, missing) : out(true, `All ${total} have one`));
  }
  if (check.kind !== "match") return out(null, "Read");
  if (i.source === null) return unread();
  if (i.oneList) return out(null, "One list for every company, so it cannot be checked per company");
  const want = check.filled ? i.source.filter((r) => text(r[check.filled!])) : i.source;
  if (!want.length) return out(null, "The old company has none to compare");
  const gone = [...check.on, ...(check.filled ? [check.filled] : [])].find((f) => !want.some((r) => f in r));
  if (gone) return out(null, `D365 did not give the field ${gone}`);
  const missing: string[] = [];
  for (const t of i.targets) {
    const have = new Set(t.rows!.filter((r) => !check.filled || text(r[check.filled])).map((r) => keyOf(r, check.on).toLowerCase()));
    for (const r of want) if (!have.has(keyOf(r, check.on).toLowerCase())) missing.push(`${t.code} · ${keyOf(r, check.on)}`);
  }
  return settle(missing.length ? out(false, `${missing.length} missing`, missing) : out(true, "All there"));
}
