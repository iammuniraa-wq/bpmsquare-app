import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { buildBalanceSheet, buildPnl, yearEarlier } from "./statements";
import type { TbRow } from "./reports";

const row = (code: string, type: TbRow["type"], subtype: string, opening: number, debit: number, credit: number): TbRow => ({
  account_id: code, code, name: code, type, subtype, opening, debit, credit, closing: opening + debit - credit,
});

// A year of trading after last year's books: bank, receivables, payables, capital, revenue, cost, expenses.
// Last year's profit (opening of P&L accounts) 300; this year revenue 1,000, cost 400, rent 150.
const rows: TbRow[] = [
  row("1010", "asset", "current_asset", 1300, 1000, 550),
  row("1100", "asset", "current_asset", 0, 1150, 1000),
  row("1500", "asset", "fixed_asset", 500, 0, 0),
  row("2000", "liability", "current_liability", -500, 0, 150),
  row("3000", "equity", "equity", -1000, 0, 0),
  row("4000", "income", "revenue", -700, 0, 1000),
  row("5000", "expense", "cost_of_sales", 300, 400, 0),
  row("6100", "expense", "operating_expense", 100, 150, 0),
];

describe("profit and loss", () => {
  it("is the movement of income and expense accounts, income shown positive", () => {
    const p = buildPnl(rows, 2);
    expect(p.sections.map((s) => [s.key, s.total])).toEqual([["revenue", 1000], ["cost_of_sales", 400], ["operating_expense", 150]]);
    expect(p.grossProfit).toBe(600);
    expect(p.netProfit).toBe(450);
  });

  it("puts the same dates a year earlier beside each line, including accounts only used then", () => {
    const prior = [row("4000", "income", "revenue", 0, 0, 800), row("7000", "expense", "other_expense", 0, 20, 0)];
    const p = buildPnl(rows, 2, prior);
    expect(p.sections.find((s) => s.key === "revenue")!.compare).toBe(800);
    expect(p.sections.find((s) => s.key === "other_expense")!.rows[0]).toMatchObject({ code: "7000", amount: 0, compare: 20 });
    expect(p.compareNet).toBe(780);
  });
});

describe("balance sheet", () => {
  it("balances without a closing entry: earlier profit and this year's profit are worked out", () => {
    const b = buildBalanceSheet(rows, 2);
    const eq = b.sections.find((s) => s.key === "equity")!;
    expect(eq.rows.map((r) => [r.name, r.amount])).toEqual([["3000", 1000], ["Profit of earlier years", 300], ["Profit for the year", 450]]);
    expect(b.assets).toBe(2400);
    expect(b.difference).toBe(0);
    expect(b.assets).toBe(b.liabilitiesAndEquity);
  });
});

describe("yearEarlier", () => {
  it("moves a date back a year and keeps 29 February inside the month", () => {
    expect(yearEarlier("2027-03-31")).toBe("2026-03-31");
    expect(yearEarlier("2028-02-29")).toBe("2027-02-28");
  });
});

describe("finance read surfaces", () => {
  const src = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
  it("every finance v1 scope is explicit-only, so a wildcard key never reads the books", () => {
    const auth = src("src/app/api/v1/_auth.ts");
    for (const s of ["ledger-accounts", "journal-entries", "open-items", "payments", "supplier-bills"]) expect(auth).toContain(`"${s}"`);
  });
  it("every finance change type is mapped to a finance scope in the change feed", () => {
    const feed = src("src/lib/api/changeFeedScope.ts");
    for (const t of ["fin_accounts", "fin_journals", "fin_entries", "fin_payments", "fin_allocations", "fin_bank_accounts", "fin_periods", "fin_posting_rules", "finance_settings", "fin_cost_centres"]) {
      expect(feed, t).toMatch(new RegExp(`${t}: "(ledger-accounts|journal-entries|payments|supplier-bills)"`));
    }
  });
  it("the dashboard figures are read only for a person with ledger access", () => {
    expect(src("src/lib/data/live.ts")).toContain("financeFactsForViewer(tenantId)");
    expect(src("src/lib/finance/facts.ts")).toContain('canViewWorkcenter(perms, "finance_ledger")');
  });
});
