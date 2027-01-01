// Rule picking (design 3.1): among active rules of the event and amount key whose every `match` key equals the fact, the
// one with the most match keys wins; a tie goes to the lowest seq. Pure: no database.

export const MATCH_KEYS = ["vat_category", "item_type", "product_category_id", "entity_id", "billing_kind", "movement_type"] as const;
export type MatchKey = (typeof MATCH_KEYS)[number];
export type Facts = Partial<Record<MatchKey, string | null>>;

export type PostingRule = {
  id: string; event: string; amount_key: string; side: "debit" | "credit"; role: string | null; account_id: string | null;
  match: Record<string, string>; seq: number; active: boolean;
};

export function pickRule(rules: PostingRule[], event: string, amountKey: string, facts: Facts): PostingRule | null {
  let best: PostingRule | null = null;
  let bestKeys = -1;
  for (const rule of rules) {
    if (!rule.active || rule.event !== event || rule.amount_key !== amountKey) continue;
    const keys = Object.entries(rule.match ?? {});
    if (!keys.every(([k, v]) => (facts as Record<string, unknown>)[k] === v)) continue;
    if (keys.length > bestKeys || (keys.length === bestKeys && best && rule.seq < best.seq)) { best = rule; bestKeys = keys.length; }
  }
  return best;
}

/** The account a rule posts to: its own account wins over its role. */
export function resolveAccount(rule: PostingRule, roles: Record<string, string>): string | null {
  return rule.account_id ?? (rule.role ? roles[rule.role] ?? null : null);
}

export const cleanMatch = (raw: unknown): Record<string, string> | null => {
  if (raw == null) return {};
  if (typeof raw !== "object" || Array.isArray(raw)) return null;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!(MATCH_KEYS as readonly string[]).includes(k)) return null;
    if (v === "" || v == null) continue;
    if (typeof v !== "string" || v.length > 80) return null;
    out[k] = v;
  }
  return out;
};
