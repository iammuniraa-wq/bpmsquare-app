import type { Canonical, CompanyMap, FieldRule, Metric, ObjectId, SourceRow, Totals, TotalsLine } from "../contract";
import { METRICS, METRIC_LABEL } from "../contract";
import { OBJECT_BY_ID } from "../model/objects";
import { planCompanies } from "./check";
import { currencyDecimals, fromUnits, sumUnits, toUnits } from "./decimal";
import { parseNumber } from "./parse";

// Old and new, side by side. Sums are exact (whole millionths), so a difference shown here is a real difference and never rounding.

/** Which records a total is made of. */
export const METRIC_OBJECT: Record<Metric, ObjectId> = {
  debit: "ledger_balances", credit: "ledger_balances", customers: "customer_invoices", vendors: "vendor_invoices", stock: "stock_on_hand", bank: "bank_balances",
};
/** The field of that record that is added up; always the amount in company currency. */
export const METRIC_FIELD: Record<Metric, string> = { debit: "debit", credit: "credit", customers: "amount_lcy", vendors: "amount_lcy", stock: "value", bank: "amount_lcy" };

/** Half of the smallest unit of the company currency; unknown: half a thousandth, so a difference in a third decimal is never hidden. */
const tolerance = (currency: string | null): bigint => toUnits(0.5 / 10 ** Math.min(3, currencyDecimals(currency)));

export type CompareInput = {
  companies: readonly CompanyMap[];
  included: ReadonlySet<ObjectId>;
  /** Control totals of the old system, by OLD company. */
  control: readonly { metric: Metric; company: string; old_amount: number | null }[];
  /** What the new system holds after the run, by NEW company. */
  loaded: readonly { metric: Metric; company: string; new_amount: number | null }[];
  /** Totals the new system cannot give back. */
  byHand?: readonly Metric[];
  /** "metric|NEWCOMPANY" the user ticked as checked by hand. */
  ticked?: ReadonlySet<string>;
};

/**
 * One line per total and new company. The old side adds up every old company that ends in the new one; when one of them has no control total,
 * the old side is "Not read" (null) rather than a part sum that could match by accident.
 */
export function compareTotals({ companies, included, control, loaded, byHand, ticked }: CompareInput): TotalsLine[] {
  const plan = planCompanies(companies);
  const groups = new Map<string, { code: string; currency: string | null; old: string[] }>();
  for (const c of companies) {
    const p = plan(c.old_code);
    if (!p || p.skip || p.problem) continue;
    const id = p.new_code.toUpperCase();
    const g = groups.get(id) ?? { code: p.new_code, currency: p.new_currency, old: [] };
    g.old.push(c.old_code.trim().toUpperCase());
    groups.set(id, g);
  }
  const oldBy = new Map<string, number>();
  for (const t of control) if (typeof t.old_amount === "number") oldBy.set(t.metric + "\u0001" + t.company.trim().toUpperCase(), t.old_amount);
  const newBy = new Map<string, number>();
  for (const t of loaded) if (typeof t.new_amount === "number") newBy.set(t.metric + "\u0001" + t.company.trim().toUpperCase(), t.new_amount);

  const lines: TotalsLine[] = [];
  for (const metric of METRICS) {
    const object = METRIC_OBJECT[metric];
    if (!included.has(object)) continue;
    for (const [id, g] of groups) {
      const parts = g.old.map((code) => oldBy.get(metric + "\u0001" + code));
      const old_amount = parts.every((p): p is number => p !== undefined) ? fromUnits(sumUnits(parts)) : null;
      const new_amount = newBy.get(metric + "\u0001" + id) ?? null;
      const gap = old_amount !== null && new_amount !== null ? toUnits(new_amount) - toUnits(old_amount) : null;
      const hand = new_amount === null && !!byHand?.includes(metric);
      lines.push({
        metric, label: METRIC_LABEL[metric], company: g.code, old_amount, new_amount,
        difference: gap === null ? null : fromUnits(gap),
        match: hand ? !!ticked?.has(`${metric}|${id}`) : gap !== null && (gap < BigInt(0) ? -gap : gap) < tolerance(g.currency),
        ...(hand ? { by_hand: true } : {}),
        object,
        from_rows: false,
      });
    }
  }
  return lines;
}

const METRICS_OF = (object: ObjectId): Metric[] => METRICS.filter((m) => METRIC_OBJECT[m] === object);

/** Totals of checked records (or their data). For a files project, where no old system can be asked for a control total. */
export function totalsFromRows(object: ObjectId, records: readonly (Canonical | { data: Canonical | null })[]): Totals {
  const out: Totals = {};
  for (const metric of METRICS_OF(object)) {
    const field = METRIC_FIELD[metric];
    out[metric] = fromUnits(sumUnits(records.map((r) => {
      const data = (r as { data?: unknown }).data !== undefined && typeof (r as { data?: unknown }).data === "object" ? (r as { data: Canonical | null }).data : (r as Canonical);
      const v = data ? data[field] : null;
      return typeof v === "number" ? v : null;
    })));
  }
  return out;
}

/** The same from rows as the file gave them, before any check: the amount columns chosen on the Fields tab are added up. A value that is not a number is left out (its record waits). */
export function totalsFromRaw(object: ObjectId, fields: readonly FieldRule[], rows: readonly SourceRow[]): Totals {
  const out: Totals = {};
  const def = OBJECT_BY_ID[object];
  for (const metric of METRICS_OF(object)) {
    const rule = fields.find((f) => f.field === METRIC_FIELD[metric]);
    if (!def.fields.some((f) => f.id === METRIC_FIELD[metric])) continue;
    out[metric] = fromUnits(sumUnits(rows.map((raw) => {
      const v = !rule || rule.rule === "empty" ? null : rule.rule === "fixed" ? (rule.fixed ?? null) : rule.source ? (raw[rule.source] ?? null) : null;
      const n = parseNumber(v);
      return n.ok ? n.value : null;
    })));
  }
  return out;
}
