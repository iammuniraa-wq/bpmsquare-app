import type { TbRow } from "./reports";
import { roundTo } from "./money";

// Profit and loss and balance sheet, built from trial-balance rows (design 4 and D12). Pure: the route fetches the rows.
// Amounts are shown the natural way round: income, liabilities and equity positive when they are credits.
// There is no year-end closing entry (D12): "Profit of earlier years" is the opening of the income and expense accounts at
// the start of the fiscal year, and "Profit for the year" their movement since, so assets = liabilities + equity always.

export type StatementRow = { account_id: string; code: string; name: string; amount: number; compare?: number };
export type StatementSection = { key: string; label: string; rows: StatementRow[]; total: number; compare?: number };
export type Pnl = { sections: StatementSection[]; grossProfit: number; netProfit: number; compareGross?: number; compareNet?: number };
export type BalanceSheet = {
  sections: StatementSection[]; assets: number; liabilitiesAndEquity: number; difference: number;
  compareAssets?: number; compareLiabilitiesAndEquity?: number;
};

const PNL: { key: string; label: string; subtypes: string[]; sign: 1 | -1 }[] = [
  { key: "revenue", label: "Revenue", subtypes: ["revenue"], sign: -1 },
  { key: "cost_of_sales", label: "Cost of sales", subtypes: ["cost_of_sales"], sign: 1 },
  { key: "operating_expense", label: "Operating expenses", subtypes: ["operating_expense"], sign: 1 },
  { key: "other_income", label: "Other income", subtypes: ["other_income"], sign: -1 },
  { key: "other_expense", label: "Other expenses", subtypes: ["other_expense"], sign: 1 },
];

const BS: { key: string; label: string; subtypes: string[]; sign: 1 | -1 }[] = [
  { key: "fixed_asset", label: "Fixed assets", subtypes: ["fixed_asset"], sign: 1 },
  { key: "current_asset", label: "Current assets", subtypes: ["current_asset"], sign: 1 },
  { key: "current_liability", label: "Current liabilities", subtypes: ["current_liability"], sign: -1 },
  { key: "long_term_liability", label: "Long-term liabilities", subtypes: ["long_term_liability"], sign: -1 },
  { key: "equity", label: "Equity", subtypes: ["equity"], sign: -1 },
];

function section(
  def: { key: string; label: string; subtypes: string[]; sign: 1 | -1 }, rows: TbRow[], value: (r: TbRow) => number,
  decimals: number, compare?: Map<string, number>, compareMeta?: Map<string, Meta>,
): StatementSection {
  const out: StatementRow[] = rows
    .filter((r) => def.subtypes.includes(r.subtype))
    .map((r) => ({
      account_id: r.account_id, code: r.code, name: r.name, amount: roundTo(def.sign * value(r), decimals),
      ...(compare ? { compare: roundTo(def.sign * (compare.get(r.account_id) ?? 0), decimals) } : {}),
    }));
  if (compare) {
    const seen = new Set(out.map((r) => r.account_id));
    for (const [id, v] of compare) {
      if (seen.has(id) || !v) continue;
      const meta = compareMeta?.get(id);
      if (meta && def.subtypes.includes(meta.subtype)) out.push({ account_id: id, code: meta.code, name: meta.name, amount: 0, compare: roundTo(def.sign * v, decimals) });
    }
  }
  out.sort((a, b) => a.code.localeCompare(b.code));
  const total = roundTo(out.reduce((s, r) => s + r.amount, 0), decimals);
  return { key: def.key, label: def.label, rows: out, total, ...(compare ? { compare: roundTo(out.reduce((s, r) => s + (r.compare ?? 0), 0), decimals) } : {}) };
}

// Accounts that appear only in the comparison period still need a code and name.
type Meta = { code: string; name: string; subtype: string };
const metaOf = (prior?: TbRow[]) => new Map<string, Meta>((prior ?? []).map((r) => [r.account_id, { code: r.code, name: r.name, subtype: r.subtype }]));

const movement = (r: TbRow) => r.debit - r.credit;

/** P&L of a range: movement of income and expense accounts. `prior` = the same range a year earlier. */
export function buildPnl(rows: TbRow[], decimals: number, prior?: TbRow[]): Pnl {
  const meta = metaOf(prior);
  const cmp = prior ? new Map(prior.map((r) => [r.account_id, movement(r)])) : undefined;
  const sections = PNL.map((d) => section(d, rows, movement, decimals, cmp, meta));
  const t = (k: string, c = false) => { const s = sections.find((x) => x.key === k)!; return c ? s.compare ?? 0 : s.total; };
  const gross = (c = false) => roundTo(t("revenue", c) - t("cost_of_sales", c), decimals);
  const net = (c = false) => roundTo(gross(c) - t("operating_expense", c) + t("other_income", c) - t("other_expense", c), decimals);
  return { sections: sections.filter((s) => s.rows.length), grossProfit: gross(), netProfit: net(), ...(prior ? { compareGross: gross(true), compareNet: net(true) } : {}) };
}

/**
 * Balance sheet at the end of `rows`' range, where `rows` runs from the start of the fiscal year: closing balances of asset,
 * liability and equity accounts, plus profit of earlier years (opening of P&L accounts) and profit for the year (movement).
 */
export function buildBalanceSheet(rows: TbRow[], decimals: number, prior?: TbRow[]): BalanceSheet {
  const meta = metaOf(prior);
  const cmp = prior ? new Map(prior.map((r) => [r.account_id, r.closing])) : undefined;
  const sections = BS.map((d) => section(d, rows, (r) => r.closing, decimals, cmp, meta));
  const pl = (rs: TbRow[]) => rs.filter((r) => r.type === "income" || r.type === "expense");
  const earlier = (rs: TbRow[]) => roundTo(-pl(rs).reduce((s, r) => s + r.opening, 0), decimals);
  const year = (rs: TbRow[]) => roundTo(-pl(rs).reduce((s, r) => s + movement(r), 0), decimals);
  const eq = sections.find((s) => s.key === "equity")!;
  const extra: StatementRow[] = [
    { account_id: "earlier", code: "", name: "Profit of earlier years", amount: earlier(rows), ...(prior ? { compare: earlier(prior) } : {}) },
    { account_id: "year", code: "", name: "Profit for the year", amount: year(rows), ...(prior ? { compare: year(prior) } : {}) },
  ];
  eq.rows.push(...extra.filter((r) => r.amount !== 0 || (r.compare ?? 0) !== 0));
  eq.total = roundTo(eq.rows.reduce((s, r) => s + r.amount, 0), decimals);
  if (prior) eq.compare = roundTo(eq.rows.reduce((s, r) => s + (r.compare ?? 0), 0), decimals);
  const sum = (keys: string[], c = false) => roundTo(sections.filter((s) => keys.includes(s.key)).reduce((a, s) => a + (c ? s.compare ?? 0 : s.total), 0), decimals);
  const assets = sum(["fixed_asset", "current_asset"]);
  const le = sum(["current_liability", "long_term_liability", "equity"]);
  return {
    sections: sections.filter((s) => s.rows.length), assets, liabilitiesAndEquity: le, difference: roundTo(assets - le, decimals),
    ...(prior ? { compareAssets: sum(["fixed_asset", "current_asset"], true), compareLiabilitiesAndEquity: sum(["current_liability", "long_term_liability", "equity"], true) } : {}),
  };
}

/** The same date a year earlier (29 Feb → 28 Feb). */
export function yearEarlier(d: string): string {
  const [y, m, day] = d.split("-").map(Number);
  const last = new Date(Date.UTC(y - 1, m, 0)).getUTCDate();
  return `${y - 1}-${String(m).padStart(2, "0")}-${String(Math.min(day, last)).padStart(2, "0")}`;
}
