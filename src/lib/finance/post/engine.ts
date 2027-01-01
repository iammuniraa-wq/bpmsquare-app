import { pickRule, resolveAccount, type Facts, type PostingRule } from "./rules";
import { roundTo } from "../money";

// Turns the amounts a builder computed into balanced ledger lines (design 6.1). Pure.

export type Party = { type: "account" | "supplier"; id: string };
export type Amount = {
  key: string;
  value: number;
  facts?: Facts;
  /** A fixed account (the bank account's ledger account); `side` is then required. */
  accountId?: string;
  side?: "debit" | "credit";
  party?: Party | null;
  description?: string | null;
  costCentreId?: string | null;
  projectId?: string | null;
  /** Keep this amount on its own line rather than summing it into a like line (invoice revenue per line). */
  ownLine?: boolean;
};
export type EntryLine = {
  line_no: number; account_id: string; debit: number; credit: number; description: string | null; cost_centre_id: string | null;
  project_id: string | null; party_type: string | null; party_id: string | null; rule_id: string | null;
};
export type Ruleset = { rules: PostingRule[]; roles: Record<string, string> };

export const ROUNDING_LIMIT = 0.05;

export function linesFor(event: string, amounts: Amount[], set: Ruleset, decimals: number): { lines: EntryLine[] } | { error: string } {
  const raw: (Omit<EntryLine, "line_no"> & { own: boolean })[] = [];
  for (const a of amounts) {
    const value = roundTo(a.value, decimals);
    if (value === 0) continue;
    let account: string | null = a.accountId ?? null;
    let side = a.side ?? "debit";
    let ruleId: string | null = null;
    if (!account) {
      const rule = pickRule(set.rules, event, a.key, a.facts ?? {});
      if (!rule) return { error: `No posting rule for ${event} / ${a.key}` };
      account = resolveAccount(rule, set.roles);
      if (!account) return { error: `No default account for ${rule.role ?? a.key}` };
      side = rule.side;
      ruleId = rule.id;
    }
    if (value < 0) side = side === "debit" ? "credit" : "debit";
    const abs = Math.abs(value);
    raw.push({
      account_id: account, debit: side === "debit" ? abs : 0, credit: side === "credit" ? abs : 0, description: a.description ?? null,
      cost_centre_id: a.costCentreId ?? null, project_id: a.projectId ?? null, party_type: a.party?.type ?? null, party_id: a.party?.id ?? null,
      rule_id: ruleId, own: !!a.ownLine,
    });
  }
  const grouped: (Omit<EntryLine, "line_no"> & { own: boolean })[] = [];
  for (const l of raw) {
    const like = l.own ? undefined : grouped.find((g) => !g.own && g.account_id === l.account_id && (g.debit > 0) === (l.debit > 0)
      && g.cost_centre_id === l.cost_centre_id && g.project_id === l.project_id && g.party_id === l.party_id);
    if (like) { like.debit = roundTo(like.debit + l.debit, decimals); like.credit = roundTo(like.credit + l.credit, decimals); }
    else grouped.push({ ...l });
  }
  const dr = roundTo(grouped.reduce((s, l) => s + l.debit, 0), decimals);
  const cr = roundTo(grouped.reduce((s, l) => s + l.credit, 0), decimals);
  const diff = roundTo(dr - cr, decimals);
  if (diff !== 0) {
    if (Math.abs(diff) > ROUNDING_LIMIT) return { error: `The entry is out by ${diff}` };
    const acc = set.roles.rounding;
    if (!acc) return { error: "No default account for rounding" };
    grouped.push({ account_id: acc, debit: diff < 0 ? -diff : 0, credit: diff > 0 ? diff : 0, description: "Rounding", cost_centre_id: null, project_id: null, party_type: null, party_id: null, rule_id: null, own: true });
  }
  if (grouped.length === 0) return { error: "Nothing to post" };
  return { lines: grouped.map(({ own: _own, ...l }, i) => ({ ...l, line_no: i + 1 })) };
}
