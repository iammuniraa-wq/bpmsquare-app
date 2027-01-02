// The statement balance of a bank account, worked out from its statement lines (design 10). Pure, so it is tested.

import { roundTo } from "../money";

export type BalancedLine = { line_date: string; created_at: string; balance: number };
export type UnbalancedLine = { line_date: string; created_at: string; amount: number };

const after = (a: { line_date: string; created_at: string }, b: { line_date: string; created_at: string }) =>
  a.line_date > b.line_date || (a.line_date === b.line_date && a.created_at > b.created_at);

/**
 * The last running balance the bank gave, plus the signed amounts of the lines after it that came without one (a file with
 * no balance column). Null when the bank never gave a balance.
 */
export function statementBalance(last: BalancedLine | null, unbalanced: UnbalancedLine[]): number | null {
  if (!last) return null;
  const moved = unbalanced.filter((l) => after(l, last)).reduce((s, l) => s + Number(l.amount), 0);
  return roundTo(Number(last.balance) + moved, 3);
}
