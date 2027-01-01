import { linesFor, type Amount, type EntryLine, type Ruleset } from "../engine";
import { NO_VALUE_MOVEMENTS, STOCK_RULES } from "../defaultRules";

// One stock document -> one entry (design 6.2 stock.post, 7.2). Pure. Each movement picks its rule by movement type; the
// movement's signed value (positive in, negative out, a reversal the opposite of its original) decides the side, so a
// reversal document posts the mirror without a special case. Transfers and status changes carry no value: skipped.

export type StockMovement = { movement_type: string; value: number; is_reversal?: boolean };
export type StockDoc = { id: string; ref: string; posting_date: string };

/** +1 when the movement's normal value is an inflow (inventory debited), -1 when an outflow, 0 when it carries no value. */
export function normalSign(type: string): 1 | -1 | 0 {
  const rule = STOCK_RULES[type];
  if (!rule) return 0;
  return rule[0] === "inventory" ? 1 : -1;
}

export function buildStock(doc: StockDoc, movements: StockMovement[], set: Ruleset, opts: { decimals: number; goLive: string; projectId: string | null }):
  { event: "stock.post"; lines: EntryLine[] } | { skip: string } | { error: string } {
  if (doc.posting_date < opts.goLive) return { skip: "Dated before the books started: counted in the opening stock" };
  const amounts: Amount[] = [];
  for (const m of movements) {
    const value = Number(m.value ?? 0);
    if (value === 0 || NO_VALUE_MOVEMENTS.includes(m.movement_type)) continue;
    const sign = normalSign(m.movement_type);
    if (sign === 0) return { error: `No posting rule for the movement type ${m.movement_type}` };
    const v = value * sign;
    const facts = { movement_type: m.movement_type };
    const projectId = m.movement_type === "ISS_PRJ" ? opts.projectId : null;
    amounts.push({ key: "value_debit", value: v, facts, projectId }, { key: "value_credit", value: v, facts });
  }
  if (amounts.length === 0) return { skip: "Nothing of value moved" };
  const built = linesFor("stock.post", amounts, set, opts.decimals);
  if ("error" in built) return built;
  return { event: "stock.post", lines: built.lines };
}
